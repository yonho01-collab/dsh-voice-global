/**
 * The "speech service" settings card: providers, credentials and status.
 */
import { t } from '../../../shared/i18n.js'
import { CREDENTIAL_REFS } from '../../../shared/constants.js'
import { RECOGNITION_SELF_CHECK_HINT, runSynthesisCheck } from '../../../speech/selfcheck.js'
import { unwrap } from '../../../shared/remote.js'

export function createSpeechCard({ h, React, ctx, remoteService, speechOf }) {
    /**
     * Independent speech-service settings.
     *
     * The bundle ships its own speech stack, so this page has to own what the
     * official voice-call settings page used to own: ASR/TTS provider choice and
     * the Doubao credentials. Preferences go through the speech plugin's
     * ConfigForm; credentials go through the Host credential store and are never
     * echoed back.
     * @param {any} ctx - client plugin context.
     * @returns {Function} React component.
     */
  return function VoiceServiceSettings(props = {}) {
        const [catalog, setCatalog] = React.useState(null)
        const [credentials, setCredentials] = React.useState(null)
        /** DeepSeek ref is not in catalog(); undefined means "cannot tell". */
        const [deepseek, setDeepseek] = React.useState(null)
        const [formState, setFormState] = React.useState(null)
        const [providers, setProviders] = React.useState({ asrProvider: '', ttsProvider: '' })
        const [draft, setDraft] = React.useState({ apiKey: '', appId: '', accessToken: '' })
        const [failure, setFailure] = React.useState('')
        const [note, setNote] = React.useState('')
        const [busy, setBusy] = React.useState(false)
        /** In-memory self-check result: null | {state:'ok'|'fail', provider, reason}. */
        const [check, setCheck] = React.useState(null)
        const [checking, setChecking] = React.useState(false)
        const [dirtyCount, setDirtyCount] = React.useState(0)
        const formRef = React.useRef(null)

        const load = React.useCallback(async () => {
          setFailure('')
          const speech = speechOf() ?? remoteService(ctx, 'voiceSpeech')
          if (!speech) {
            setFailure(t('语音服务还没挂载：重启一次应用，或检查插件是否启用。',
              'The speech service is not mounted: restart the app or check the plugin.'))
            return
          }
          try {
            const next = unwrap(await speech.catalog(new AbortController().signal))
            setCatalog(next)
            const defaults = {
              asrProvider: next.asrProvider ?? 'deepseek',
              ttsProvider: next.ttsProvider ?? 'deepseek',
            }
            const forms = ctx.get?.('configForms')
            let saved = null
            let snapshot = null
            if (forms && next.settingsNamespace) {
              const form = forms.get(next.settingsNamespace)
              formRef.current = form
              snapshot = form.getSnapshot()
              setFormState(snapshot)
              if (snapshot.status === 'ready' && snapshot.value) {
                saved = {
                  asrProvider: snapshot.value.asrProvider ?? defaults.asrProvider,
                  ttsProvider: snapshot.value.ttsProvider ?? defaults.ttsProvider,
                  speaker: snapshot.value.speaker ?? next.voice?.speaker ?? '',
                }
              }
            }
            setProviders(saved ?? defaults)
            const remote = ctx.remote
            if (next.credentialRefs && remote?.credentials) {
              try {
                // C11: probe the Doubao refs from catalog() plus the DeepSeek ref,
                // which catalog() never reports. Booleans only, values never read.
                const refs = [...Object.values(next.credentialRefs), CREDENTIAL_REFS.deepseekApiKey]
                const response = await remote.credentials.describe(refs)
                if (response?.ok) {
                  const infos = response.value
                  const known = infos[CREDENTIAL_REFS.deepseekApiKey]
                  setDeepseek(known && typeof known.configured === 'boolean' ? known.configured : null)
                  // C11 + D1: tell the page whether this profile has any usable key.
                  const doubaoReady = infos[next.credentialRefs.apiKey]?.configured === true
                    || infos[next.credentialRefs.appId]?.configured === true
                    || infos[next.credentialRefs.accessToken]?.configured === true
                  const deepseekReady = known?.configured === true
                  props.onCredentialState?.(doubaoReady || deepseekReady ? 'configured' : 'missing')
                  setCredentials({
                    apiKey: { ref: next.credentialRefs.apiKey, ...infos[next.credentialRefs.apiKey] },
                    appId: { ref: next.credentialRefs.appId, ...infos[next.credentialRefs.appId] },
                    accessToken: { ref: next.credentialRefs.accessToken, ...infos[next.credentialRefs.accessToken] },
                  })
                } else {
                  setCredentials(null)
                }
              } catch {
                setCredentials(null)
              }
            }
          } catch (error) {
            setCatalog(null)
            setFailure(String(error?.message ?? error))
          }
        }, [])

        React.useEffect(() => { void load() }, [load])

        const saved = Boolean(draft.apiKey || draft.appId || draft.accessToken)
        const save = async () => {
          if (busy) return { ok: true, total: 0, failures: [] }
          setNote('')
          setFailure('')
          setBusy(true)
          const failures = []
          const savedDraft = { apiKey: '', appId: '', accessToken: '' }
          let total = 0
          // One failure per field, in the user's words. A key that could not be
          // written must never be reported as saved, nor silently dropped.
          const failedKeys = []
          try {
            const remote = ctx.remote
            const refs = catalog?.credentialRefs
            const entries = []
            if (draft.apiKey) entries.push(['apiKey', refs?.apiKey, draft.apiKey])
            if (draft.appId) entries.push(['appId', refs?.appId, draft.appId])
            if (draft.accessToken) entries.push(['accessToken', refs?.accessToken, draft.accessToken])
            const credentialLabels = {
              apiKey: t('豆包 API Key', 'Doubao API key'),
              appId: t('App ID', 'App ID'),
              accessToken: t('Access Token', 'Access Token'),
            }
            for (const [key, ref, value] of entries) {
              total += 1
              if (!ref || !remote?.credentials?.set) {
                // No ref to write to: the key is NOT stored. Say so per field.
                failures.push(credentialLabels[key])
                failedKeys.push(key)
                continue
              }
              try {
                await remote.credentials.set(ref, value)
                savedDraft[key] = ''
              } catch {
                failures.push(credentialLabels[key])
                failedKeys.push(key)
              }
            }
            // Providers are only submitted when the saved form actually loaded
            // and the choice differs from it; a form that never loaded is not a
            // provider failure.
            const formValue = formState?.value
            const chosen = { asrProvider: providers.asrProvider, ttsProvider: providers.ttsProvider }
            const changed = Boolean(formValue)
              && (chosen.asrProvider !== (formValue.asrProvider ?? '')
                || chosen.ttsProvider !== (formValue.ttsProvider ?? ''))
            if (changed) {
              total += 1
              if (!formRef.current?.update) {
                failures.push(t('厂商', 'provider'))
              } else {
                try {
                  const accepted = await formRef.current.update({ ...formValue, ...chosen })
                  if (!accepted) failures.push(t('厂商', 'provider'))
                } catch {
                  failures.push(t('厂商', 'provider'))
                }
              }
            }
            // Written keys leave the form; the ones that failed stay in memory
            // (not echoed anywhere) so the user can retry without retyping.
            setDraft(current => ({
              apiKey: failedKeys.includes('apiKey') ? current.apiKey : savedDraft.apiKey,
              appId: failedKeys.includes('appId') ? current.appId : savedDraft.appId,
              accessToken: failedKeys.includes('accessToken') ? current.accessToken : savedDraft.accessToken,
            }))
            if (failures.length === 0) {
              setNote(t('已应用', 'Applied'))
              setTimeout(() => setNote(''), 1600)
              await load()
            }
            const result = { ok: failures.length === 0, total, failures }
            props.onSaved?.(result)
            return result
          } catch (error) {
            setFailure(String(error?.message ?? error))
            const result = { ok: false, total: Math.max(1, total), failures: [t('语音服务', 'Speech service')] }
            props.onSaved?.(result)
            return result
          } finally {
            setBusy(false)
          }
        }

        /**
         * Synthesize one short sentence for real. Never touches the call
         * channel (C12); the result stays in memory only.
         */
        const runCheck = async () => {
          if (checking || busy) return
          const speech = speechOf() ?? remoteService(ctx, 'voiceSpeech')
          const label = providers.ttsProvider === 'doubao' ? t('豆包', 'Doubao') : 'DeepSeek'
          setChecking(true)
          setCheck(null)
          try {
            const result = await runSynthesisCheck({ speech })
            const next = result.ok
              ? { state: 'ok', provider: label }
              : { state: 'fail', provider: label, reason: result.reason || t('未知原因', 'unknown reason') }
            setCheck(next)
            props.onCheck?.(next)
          } finally {
            setChecking(false)
          }
        }

        const provider = (key, label) => h('div', { className: 'sp-seg', role: 'group', 'aria-label': label },
          h('button', {
            type: 'button',
            'aria-pressed': String(providers[key] === 'doubao'),
            onClick: () => setProviders({ ...providers, [key]: 'doubao' }),
          }, t('豆包', 'Doubao')),
          h('button', {
            type: 'button',
            'aria-pressed': String(providers[key] === 'deepseek'),
            onClick: () => setProviders({ ...providers, [key]: 'deepseek' }),
          }, t('DeepSeek', 'DeepSeek')),
        )

        const credential = (key, label, nowConfigured) => h('input', {
          key,
          type: 'password',
          className: 'sp-input',
          value: draft[key],
          autoComplete: 'off',
          placeholder: nowConfigured
            ? t('已配置（留空保留）', 'Configured (leave empty to keep)')
            : t('未填写', 'Not configured'),
          onChange: event => setDraft({ ...draft, [key]: event.target.value }),
        })

        React.useEffect(() => {
          const providerChanges = formState?.value
            ? (providers.asrProvider !== formState.value.asrProvider ? 1 : 0)
              + (providers.ttsProvider !== formState.value.ttsProvider ? 1 : 0)
            : 0
          const credentialChanges = [draft.apiKey, draft.appId, draft.accessToken].filter(Boolean).length
          const count = providerChanges + credentialChanges
          setDirtyCount(count)
          props.onDirtyChange?.(count)
        })
        React.useEffect(() => {
          if (props.api) props.api.save = save
        })

        const apiKeyConfigured = credentials?.apiKey?.configured === true
        const providerLabel = providers.ttsProvider === 'doubao' ? t('豆包', 'Doubao') : 'DeepSeek'
        const resultState = check?.state ?? 'idle'
        const resultStatus = checking
          ? t('测试中…', 'Testing…')
          : check === null ? t('未验证', 'Not verified')
            : check.state === 'ok' ? t('可用', 'Works') : t('失败', 'Failed')
        return h('div', { style: { display: 'grid', gap: 12 } },
          // Card 1: service status + self-check.
          h('section', { className: 'sp-card' },
            h('div', { className: 'sp-card-head' },
              h('h3', null, t('服务状态', 'Service status')),
              h('span', { className: 'sp-card-note' }, t('豆包 · 控制台 API Key', 'Doubao · console API key'), ' · ',
                h('span', { className: 'sp-tag', 'data-ok': String(apiKeyConfigured) },
                  apiKeyConfigured ? t('已配置', 'Configured') : t('未配置', 'Not configured'))),
            ),
            h('div', { className: 'sp-check' },
              h('div', { className: 'sp-check-head' },
                h('div', { className: 'sp-check-copy' },
                  h('b', null, t('自检', 'Self-check')),
                  h('p', null, t('会说一句 1 秒的测试语音。会消耗一次合成额度。',
                    'Speaks a one-second test sentence. Uses one synthesis request.'))),
                h('button', {
                  type: 'button',
                  className: 'sp-btn primary sm',
                  disabled: checking || busy,
                  onClick: () => void runCheck(),
                }, checking ? t('测试中…', 'Testing…') : t('试一句', 'Try it')),
              ),
              h('ul', { className: 'sp-results' },
                h('li', { className: 'sp-result', 'data-state': resultState },
                  h('span', { className: 'sp-ic' }, check?.state === 'ok' ? '✓' : check?.state === 'fail' ? '✕' : '–'),
                  h('div', { className: 'sp-result-main' },
                    h('div', { className: 'sp-result-line' },
                      h('b', null, t('合成', 'Synthesis')),
                      h('span', null, resultStatus),
                      h('em', null, providerLabel),
                      check?.state === 'fail' && check.reason ? h('i', null, check.reason) : null))),
                h('li', { className: 'sp-result', 'data-state': 'idle' },
                  h('span', { className: 'sp-ic' }, '–'),
                  h('div', { className: 'sp-result-main' },
                    h('div', { className: 'sp-result-line' },
                      h('b', null, t('识别', 'Recognition')),
                      h('span', null, t('0.11.0 提供', 'Coming in 0.11.0')),
                      h('em', null, t('需要 Key 与一段录音', 'Needs a key and a recording')))))),
            ),
          ),
          // Card 2: providers and credentials.
          h('section', { className: 'sp-card' },
            h('div', { className: 'sp-card-head' },
              h('h3', null, t('语音服务商与凭据', 'Providers and credentials')),
              h('span', { className: 'sp-card-note' }, t('凭据存在宿主凭据库', 'Stored by the Host'))),
            failure ? h('div', { className: 'sp-error' }, failure) : null,
            h('div', { className: 'sp-row' },
              h('span', { className: 'sp-key' }, t('识别', 'Recognition')),
              h('div', { className: 'sp-ctl' }, provider('asrProvider', t('识别', 'Recognition'))),
              h('span', { className: 'sp-val' }, '控制台 API Key · ', h('span', { className: 'sp-tag', 'data-ok': String(apiKeyConfigured) }, apiKeyConfigured ? t('已配置', 'Configured') : t('未配置', 'Not configured')))),
            h('div', { className: 'sp-row' },
              h('span', { className: 'sp-key' }, t('合成', 'Synthesis')),
              h('div', { className: 'sp-ctl' }, provider('ttsProvider', t('合成', 'Synthesis'))),
              h('span', { className: 'sp-val' }, '控制台 API Key · ', h('span', { className: 'sp-tag', 'data-ok': String(apiKeyConfigured) }, apiKeyConfigured ? t('已配置', 'Configured') : t('未配置', 'Not configured')))),
            h('div', { className: 'sp-row' },
              h('span', { className: 'sp-key' }, t('豆包 API Key', 'Doubao API key')),
              h('div', { className: 'sp-ctl' }, credential('apiKey', 'apiKey', apiKeyConfigured))),
            h('div', { className: 'sp-row' },
              h('span', { className: 'sp-key' }, t('DeepSeek 凭据', 'DeepSeek credentials')),
              h('div', { className: 'sp-ctl' },
                h('span', { className: 'sp-tag', 'data-ok': String(deepseek === true) },
                  deepseek === null ? t('未知', 'Unknown') : deepseek ? t('已配置', 'Configured') : t('未配置', 'Not configured'))),
              h('span', { className: 'sp-val' }, 'Key 来自 Harness 设置 · ',
                h('a', {
                  className: 'sp-link',
                  href: '#',
                  title: t('Harness 设置 → 凭据 → DEEPSEEK_API_KEY', 'Harness settings → Credentials → DEEPSEEK_API_KEY'),
                  onClick: event => {
                    event.preventDefault()
                    // No stable deep link into the Host credential UI: copy the ref and say where it goes.
                    try {
                      void globalThis.navigator?.clipboard?.writeText?.(CREDENTIAL_REFS.deepseekApiKey)
                      props.onHint?.(t(`已复制 ${CREDENTIAL_REFS.deepseekApiKey}，去 Harness 设置 → 凭据粘贴。`,
                        `Copied ${CREDENTIAL_REFS.deepseekApiKey}; paste it under Harness settings → Credentials.`))
                    } catch {
                      props.onHint?.(t(`去 Harness 设置 → 凭据，填入 ${CREDENTIAL_REFS.deepseekApiKey}。`,
                        `Open Harness settings → Credentials and fill ${CREDENTIAL_REFS.deepseekApiKey}.`))
                    }
                  },
                }, t('去设置', 'Settings')))),
            h('div', { className: 'sp-row', style: { alignItems: 'flex-start' } },
              h('span', { className: 'sp-key' }, t('使用旧版凭据', 'Legacy credentials')),
              h('div', { className: 'sp-ctl', style: { flexDirection: 'column', alignItems: 'stretch' } },
                h('details', { className: 'sp-more' },
                  h('summary', { tabIndex: 0, title: t('点击展开旧版凭据', 'Click to expand legacy credentials') },
                    t('App ID + Access Token', 'App ID + Access Token')),
                  h('div', { className: 'sp-more-body' },
                    credential('appId', 'appId', credentials?.appId?.configured === true),
                    credential('accessToken', 'accessToken', credentials?.accessToken?.configured === true)))),
            ),
            h('div', { className: 'sp-row' },
              h('span', { className: 'sp-key' }, t('没有 Key？', 'No key?')),
              h('div', { className: 'sp-ctl' },
                h('a', { className: 'sp-link', href: 'https://console.volcengine.com/speech/service/8', target: '_blank', rel: 'noreferrer' },
                  t('去豆包控制台开通 →', 'Open the Doubao console →')))),
            h('div', { className: 'sp-foot' },
              h('span', { className: 'sp-hint' },
                t('凭据存在宿主凭据库，不会回显；外观、快捷键、音量这些偏好存在本机浏览器。',
                  'Credentials live in the Host store and are never echoed; preferences live in this browser.')),
              note ? h('span', { className: 'sp-val' }, note) : null),
          ),
        )
      }
    }
