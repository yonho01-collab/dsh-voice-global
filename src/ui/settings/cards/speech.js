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
          if (busy) return
          setNote('')
          setBusy(true)
          try {
            const remote = ctx.remote
            const refs = catalog?.credentialRefs
            if (saved && remote?.credentials && refs) {
              const entries = []
              if (draft.apiKey) entries.push([refs.apiKey, draft.apiKey])
              if (draft.appId) entries.push([refs.appId, draft.appId])
              if (draft.accessToken) entries.push([refs.accessToken, draft.accessToken])
              for (const [ref, value] of entries) {
                await remote.credentials.set(ref, value)
              }
            }
            const changed = providers.asrProvider !== (formState?.value?.asrProvider ?? '')
              || providers.ttsProvider !== (formState?.value?.ttsProvider ?? '')
            if (changed && formRef.current?.update) {
              const accepted = await formRef.current.update({
                ...(formState?.value ?? {}),
                asrProvider: providers.asrProvider,
                ttsProvider: providers.ttsProvider,
              })
              if (!accepted) throw new Error(t('语音服务拒绝了这组设置', 'The speech service refused these settings'))
            }
            setDraft({ apiKey: '', appId: '', accessToken: '' })
            setNote(t('已应用', 'Applied'))
            await load()
            setTimeout(() => setNote(''), 1600)
          } catch (error) {
            setFailure(String(error?.message ?? error))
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

        const provider = (key, label) => h('div', { className: 'vg-set-seg', role: 'group', 'aria-label': label },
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
          className: 'vg-set-input',
          value: draft[key],
          autoComplete: 'off',
          placeholder: nowConfigured
            ? t('已配置（留空保留）', 'Configured (leave empty to keep)')
            : t('未填写', 'Not configured'),
          onChange: event => setDraft({ ...draft, [key]: event.target.value }),
        })

        const ready = catalog !== null && failure === ''
        return h('div', { className: 'vg-set-card' },
          h('div', { className: 'vg-set-card-head' },
            t('语音服务', 'Speech service'),
            h('span', { className: 'sub' }, catalog
              ? t('豆包 · 已保存 · 未验证', 'Doubao · saved · not verified')
              : failure ? t('不可用', 'Unavailable') : t('检查中…', 'Checking…')),
          ),
          h('div', { className: 'vg-set-row' },
            h('span', { className: 'vg-set-key' }, t('识别', 'Recognition'), h('small', null, t('你在说什么', 'What you say'))),
            h('div', { className: 'vg-set-ctl' }, provider('asrProvider', t('识别', 'Recognition'))),
            h('span', { className: 'vg-set-val' }, failure ? t('不可用', 'Down') : RECOGNITION_SELF_CHECK_HINT),
          ),
          h('div', { className: 'vg-set-row' },
            h('span', { className: 'vg-set-key' }, t('合成', 'Synthesis'), h('small', null, t('它用什么声音', 'How it sounds'))),
            h('div', { className: 'vg-set-ctl' }, provider('ttsProvider', t('合成', 'Synthesis'))),
          ),
          h('div', { className: 'vg-set-row', style: { alignItems: 'flex-start' } },
            h('span', { className: 'vg-set-key' }, t('自检', 'Self-check'), h('small', null, t('真的合成一句', 'A real synthesis request'))),
            h('div', { className: 'vg-set-ctl', style: { flexDirection: 'column', alignItems: 'stretch', gap: 6 } },
              h('button', {
                type: 'button',
                className: 'vg-set-btn',
                disabled: checking || busy,
                onClick: () => void runCheck(),
              }, checking ? t('测试中…', 'Testing…') : t('试一句', 'Try it')),
              h('div', { className: 'vg-set-check', 'data-state': check?.state ?? 'idle' },
                checking
                  ? t('正在合成一句「测试」…', 'Synthesizing one short sentence…')
                  : check === null
                    ? t('还没验证：点「试一句」会真合成一小段音频，结果只留这次打开里。',
                      'Not verified yet: “Try it” synthesizes one short sentence; the result is not saved.')
                    : check.state === 'ok'
                      ? t(`合成可用 · ${check.provider}`, `Synthesis works · ${check.provider}`)
                      : t(`合成失败 · ${check.provider} · ${check.reason}`, `Synthesis failed · ${check.provider} · ${check.reason}`)),
            ),
          ),
          failure ? h('div', { className: 'vg-set-error' }, failure) : null,
          h('details', { className: 'vg-set-details', open: !(credentials?.apiKey?.configured ?? false) },
            h('summary', null, t('豆包凭据', 'Doubao credentials')),
            h('div', { className: 'vg-set-creds' },
              h('div', { className: 'vg-set-key' }, t('豆包 API Key', 'Doubao API key')),
              credential('apiKey', 'apiKey', credentials?.apiKey?.configured === true),
              h('div', { className: 'vg-set-key', style: { marginTop: 4 } }, t('旧控制台 App ID', 'Legacy App ID')),
              credential('appId', 'appId', credentials?.appId?.configured === true),
              h('div', { className: 'vg-set-key' }, t('旧控制台 Access Token', 'Legacy access token')),
              credential('accessToken', 'accessToken', credentials?.accessToken?.configured === true),
            ),
            h('p', { className: 'vg-set-note' },
              t('API Key 优先；也可以填旧控制台的 App ID + Access Token。凭据保存在宿主凭据库，不会回显。',
                'The API key takes priority; the legacy App ID + Access token also works. Credentials are stored by the Host and never echoed.')),
          ),
          h('div', { className: 'vg-set-row', style: { justifyContent: 'flex-end' } },
            note ? h('span', { className: 'vg-set-val', style: { marginLeft: 0, marginRight: 'auto' } }, note) : null,
            h('button', { type: 'button', className: 'vg-set-btn primary', disabled: busy, onClick: () => void save() },
              busy ? t('保存中…', 'Saving…') : t('应用', 'Apply')),
          ),
        )
      }
    }
