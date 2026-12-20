/**
 * Settings page: the header, the five cards and the save actions.
 */
import { appBus as bus, BUS } from '../../bus.js'
import { STORAGE, VOICE_WORKSPACE_TITLE } from '../../shared/constants.js'
import { DEFAULT_SETTINGS, loadSettings, pacingPromptPending, acceptPacingDefaults, keepPacing, saveSettings } from '../../shared/settings.js'
import { trace } from '../../shared/debug.js'
import { t } from '../../shared/i18n.js'
import { unwrap } from '../../shared/remote.js'
import { createControls } from './controls.js'
import { computeStatus } from './status.js'

    /**
     * Settings page for the call preferences this plugin owns.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
export function createSettingsPage({ h, React, cards, speechOf, callObserver }) {
  return function VoiceGlobalSettings() {
        const [draft, setDraft] = React.useState(() => loadSettings())
        const [status, setStatus] = React.useState(null)
        const [note, setNote] = React.useState('')
        const [microphones, setMicrophones] = React.useState([])
        /** Catalog/describe could not be read: header is neutral, never "saved". */
        const [readError, setReadError] = React.useState(false)
        const [savedDraft, setSavedDraft] = React.useState(() => loadSettings())
        const [serviceDirty, setServiceDirty] = React.useState(0)
        const [saveResult, setSaveResult] = React.useState(null)
        /** Kept for the speech card's existing credential-state callback. */
        const [, setCredentialState] = React.useState('unknown')
        const [hint, setHint] = React.useState('')
        const [saving, setSaving] = React.useState(false)
        /** Synchronous latch: `saving` only disables buttons after a re-render. */
        const savingRef = React.useRef(false)
        /** The speech card registers its save action here. */
        const serviceApi = React.useRef({})
        /** The user changed silenceMs / firstChunkChars while the prompt was open. */
        const pacingTouched = React.useRef(false)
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

        /** Write one setting into the local draft; a new edit drops the note. */
        const set = (key, value) => {
          setNote('')
          if (key === 'silenceMs' || key === 'firstChunkChars') pacingTouched.current = true
          setDraft(current => ({ ...current, [key]: value }))
        }
        /**
         * One-time pacing prompt: shown only while the raw stored values are
         * still the old defaults and the user has not chosen. Read from storage
         * on every render so the choice hides it at once.
         */
        const pacingPending = pacingPromptPending()
        const pacingWriteFailed = () => {
          setHint(t('保存失败：无法写入本机设置，请检查浏览器存储空间或权限后重试。',
            'Save failed: local settings could not be written. Check storage space or permissions and try again.'))
        }
        const useNewPacing = () => {
          if (savingRef.current) return
          try {
            const next = acceptPacingDefaults()
            pacingTouched.current = false
            setHint('')
            setDraft(current => ({
              ...current,
              silenceMs: next.silenceMs,
              firstChunkChars: next.firstChunkChars,
              pacingChoice: next.pacingChoice,
            }))
            setSavedDraft(current => ({
              ...current,
              silenceMs: next.silenceMs,
              firstChunkChars: next.firstChunkChars,
              pacingChoice: next.pacingChoice,
            }))
          } catch {
            // A failed write must leave the prompt and the stored values alone.
            pacingWriteFailed()
          }
        }
        const keepMyPacing = () => {
          if (savingRef.current) return
          try {
            const next = keepPacing()
            pacingTouched.current = false
            setHint('')
            setDraft(current => ({ ...current, pacingChoice: next.pacingChoice }))
            setSavedDraft(current => ({ ...current, pacingChoice: next.pacingChoice }))
          } catch {
            pacingWriteFailed()
          }
        }
        /** Fields the local draft changed since the last save (one per key). */
        const prefDirty = Object.keys({ ...draft, ...savedDraft })
          .filter(key => !Object.is(draft[key], savedDraft[key])).length
        const dirtyCount = prefDirty + serviceDirty

        /**
         * The page's only submit: the speech card first (credentials and
         * providers), then the local preferences. One action, one storage path.
         */
        const save = async () => {
          if (savingRef.current) return
          savingRef.current = true
          setSaving(true)
          setNote('')
          // A new save replaces the previous persistent failure summary. If it
          // fails again the new failure list is published when the attempt ends.
          setSaveResult(null)
          let result = { ok: true, total: 0, failures: [] }
          let localWrite = false
          try {
            const run = serviceApi.current?.save
            if (typeof run === 'function') result = (await run()) ?? result
            // A user who edits either pacing value while the prompt is open
            // has made the choice by hand: record it so the prompt stays gone.
            const manualPacing = pacingPromptPending() && pacingTouched.current
            const patch = manualPacing ? { ...draft, pacingChoice: 'manual' } : draft
            localWrite = true
            const next = saveSettings(patch)
            if (manualPacing) trace('pacing:choice manual')
            pacingTouched.current = false
            setDraft(next)
            // The preference half did save; the service half is reported through
            // saveResult, so the header shows "已保存 N/M" instead of "已保存".
            setSavedDraft(next)
            bus.emit(BUS.skinChanged)
            // The composer phone button reads its own switch; tell it to repaint.
            bus.emit(BUS.settingsChanged)
            if (result.total > 0 || result.ok) {
              setSaveResult(result)
            }
            // Only a complete save says "saved"; a partial one keeps the
            // failure in the header instead of flashing success over it.
            if (result.failures.length === 0) {
              setHint('')
              // Short-lived: the note must never cover a later dirty count or a
              // self-check result, so it clears itself and any new edit or
              // check drops it immediately (below).
              setNote(t('已保存', 'Saved'))
              setTimeout(() => setNote(''), 1600)
            }
          } catch (error) {
            if (localWrite) {
              // The Host half may have saved, but the local preference write
              // did not: say that plainly instead of reporting success.
              const failures = [...(Array.isArray(result.failures) ? result.failures : []), t('本机设置', 'Local settings')]
              setSaveResult({ ok: false, total: Math.max(1, (Number(result.total) || 0) + 1), failures })
              pacingWriteFailed()
            } else {
              // A throwing service save is a failure, never a silent success.
              result = { ok: false, total: Math.max(1, result.total ?? 0), failures: [t('语音服务', 'Speech service')] }
              setSaveResult(result)
              setHint('')
            }
          } finally {
            savingRef.current = false
            setSaving(false)
          }
        }

        // The header reports save/read state only; preview results stay in
        // their card and never become "合成可用/合成失败".
        const statusLine = computeStatus({
          dirty: dirtyCount,
          saveResult,
          readError,
        })
        const failureList = Array.isArray(saveResult?.failures) ? saveResult.failures : []
        const saveFailure = failureList.length === 0
          ? ''
          : t(`保存失败：${failureList.join('、')}未生效`,
            `Save failed: ${failureList.join(', ')} did not take effect`)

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
          saveFailure
            ? h('p', {
              className: 'sp-hint sp-save-failure',
              role: 'status',
              'aria-live': 'polite',
            }, saveFailure)
            : null,
          hint ? h('p', { className: 'sp-hint', role: 'status' }, hint) : null,
          h('nav', { className: 'sp-tabs', role: 'tablist', 'aria-label': t('设置分组', 'Settings groups') },
            ...tabs.map(tabButton),
          ),
          h('div', { className: 'sp-body' },
            // Top of the settings page, above every tab: the two values it
            // changes live in different tabs, so the prompt must not hide in one.
            pacingPending ? h('section', { className: 'sp-card sp-prompt', role: 'note', 'aria-label': t('新节奏提示', 'New pacing') },
              h('div', { className: 'sp-prompt-main' },
                h('span', { className: 'sp-prompt-mark', 'aria-hidden': 'true' }),
                h('div', null,
                  h('b', null, t('新节奏可用：续说约 0.9 秒 + 第一句完整再读', 'New pacing available: about 0.9 s to keep talking, and read the first sentence in full')),
                  h('p', null, t('你之前保存的是旧默认值（断句静音 400 ms、第一句开口字符 10）。要换成新默认吗？', 'You saved the old defaults (end-of-speech silence 400 ms, first-chunk characters 10). Switch to the new defaults?'),
                    h('b', null, t('只改这两项，其他设置不动。', 'Only these two change; everything else stays.'))),
                ),
              ),
              h('div', { className: 'sp-prompt-actions' },
                h('button', { type: 'button', className: 'sp-btn primary', disabled: saving, onClick: useNewPacing }, t('使用新节奏', 'Use the new pacing')),
                h('button', { type: 'button', className: 'sp-btn', disabled: saving, onClick: keepMyPacing }, t('保留我的设置', 'Keep my settings')),
                h('span', { className: 'sp-prompt-note' }, t('不选就保持现在的值', 'Leave it to keep your values')),
              ),
            ) : null,
            // The speech card owns the service half of this page: it registers
            // its save action here, reports dirty/changed/credential state, and
            // asks the page to show notes. All five are required — without them
            // 保存 never reaches the service, the dirty count stays 0 and the
            // header would claim success for a save that did not happen.
            h('div', { key: 'service-pane', 'data-pane': 'service', style: tab === 'service' ? null : { display: 'none' } },
            tab === 'service' ? h(cards.speech, {
              key: 'service',
              api: serviceApi.current,
              onSaved: setSaveResult,
              onDirtyChange: setServiceDirty,
              onCredentialState: setCredentialState,
              onLoadState: state => setReadError(state?.status === 'unknown'),
              onHint: setHint,
              callObserver: callObserver,
              saving: saving,
              isSaving: () => savingRef.current,
            }) : null),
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
