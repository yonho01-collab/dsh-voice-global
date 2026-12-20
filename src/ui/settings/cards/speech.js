/**
 * The "speech service" settings card: the voice preview and the saved
 * providers/credentials it depends on.
 */
import { t } from '../../../shared/i18n.js'
import { createVoicePreview, failureReasonText, providerName } from '../../../speech/preview.js'

/**
 * Build the S1–S7/N1 view from the preview snapshot. The provider in S1/S4/S5
 * is the saved/actual one, never the form draft.
 * @param {object} snapshot - preview controller snapshot.
 * @param {{dirty?: boolean, saving?: boolean, busy?: boolean}} flags - view flags.
 * @returns {object} text, kind and button state for the card.
 */
function previewView(snapshot, { dirty = false, saving = false, busy = false } = {}) {
  const saved = providerName(snapshot.provider)
  const actual = providerName(snapshot.runProvider)
  let kind = 'idle'
  let icon = 'dot'
  let button = t('试听声音', 'Play a test voice')
  let main = ''
  let sub = ''
  let disabled = false

  if (snapshot.callActive) {
    kind = 'call'
    icon = 'phone'
    disabled = true
    main = t('通话中不可试听，挂断后再试', 'Preview is unavailable during a call. Hang up and try again.')
    if (saved !== '') sub = t('当前生效服务商：', 'Current provider: ') + saved
  } else if (snapshot.phase === 'preparing') {
    kind = 'preparing'
    icon = 'spin'
    button = t('正在准备…', 'Preparing…')
    disabled = true
    main = t('正在准备声音…', 'Preparing the voice…')
    if (actual !== '') main += ` · ${t('服务商：', 'Provider: ')}${actual}`
  } else if (snapshot.phase === 'playing') {
    kind = 'playing'
    icon = 'bars'
    button = t('正在播放…', 'Playing…')
    disabled = true
    main = t('正在播放…', 'Playing…')
    if (actual !== '') main += ` · ${t('服务商：', 'Provider: ')}${actual}`
  } else if (snapshot.phase === 'done') {
    kind = 'done'
    icon = 'check'
    main = t('已播放完成', 'Playback complete')
    if (actual !== '') main += ` · ${t('服务商：', 'Provider: ')}${actual}`
    sub = t('没听到？检查系统音量和输出设备', "Didn't hear it? Check your system volume and output device.")
  } else if (snapshot.phase === 'failed') {
    kind = 'fail'
    icon = 'alert'
    button = t('重试', 'Retry')
    main = t('播放失败', 'Playback failed')
    if (actual !== '') main += ` · ${t('服务商：', 'Provider: ')}${actual}`
    sub = failureReasonText(snapshot.reason)
  } else if (snapshot.load === 'unconfigured') {
    kind = 'unconfigured'
    icon = 'info'
    disabled = true
    main = t('未配置可用于合成的凭据，先在下方配置后再试听',
      'No usable speech synthesis credentials. Configure them below and try again.')
    if (saved !== '') sub = `${t('当前生效服务商：', 'Current provider: ')}${saved} · ${t('不会发起请求', 'no request will be made')}`
  } else if (snapshot.load === 'unknown') {
    kind = 'unconfigured'
    icon = 'info'
    disabled = true
    main = t('无法确认可用的语音合成配置，请检查语音服务后再试听',
      'Could not confirm a usable speech synthesis configuration. Check the speech service and try again.')
  } else if (snapshot.load === 'loading') {
    kind = 'idle'
    icon = 'dot'
    disabled = true
    main = t('尚未试听', 'Not tried yet')
  } else {
    kind = 'idle'
    icon = 'dot'
    main = saved === ''
      ? t('尚未试听', 'Not tried yet')
      : `${t('尚未试听', 'Not tried yet')} · ${t('当前生效服务商：', 'Current provider: ')}${saved}`
  }

  let notice = ''
  if (dirty && (kind === 'idle' || kind === 'done' || kind === 'fail')) {
    notice = saved === ''
      ? t('有未保存的修改：本次试听仍按已保存的配置进行，保存后才会使用新配置。',
        'Unsaved changes: this preview still uses the saved configuration; save to use the new settings.')
      : t(`有未保存的修改：本次试听仍按已保存的配置（${saved}）进行，保存后才会使用新配置。`,
        `Unsaved changes: this preview still uses the saved configuration (${saved}); save to use the new settings.`)
  }
  if (saving || busy) disabled = true
  const subExtra = kind === 'fail' && snapshot.reason === 'rejected'
    ? t('检查下方合成凭据后再试。', 'Check the synthesis credentials below and try again.')
    : ''
  return { kind, icon, button, disabled, main, sub, notice, subExtra }
}

export function createSpeechCard({ h, React, ctx, remoteService, speechOf }) {
  const svgProps = {
    className: 'icon',
    viewBox: '0 0 24 24',
    'aria-hidden': 'true',
    focusable: 'false',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  }
  const checkGlyph = () => h('svg', svgProps,
    h('path', { d: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0' }),
    h('path', { d: 'M9 12l2 2l4 -4' }))
  const alertGlyph = () => h('svg', svgProps,
    h('path', { d: 'M12 9v4' }),
    h('path', { d: 'M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0' }),
    h('path', { d: 'M12 16h.01' }))
  const infoGlyph = () => h('svg', svgProps,
    h('path', { d: 'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0' }),
    h('path', { d: 'M12 9h.01' }),
    h('path', { d: 'M11 12h1v4h1' }))
  const phoneGlyph = () => h('svg', svgProps,
    h('path', { d: 'M5 4h4l2 5l-2.5 1.5a11 11 0 0 0 5 5l1.5 -2.5l5 2v4a2 2 0 0 1 -2 2a16 16 0 0 1 -15 -15a2 2 0 0 1 2 -2' }))
  const statusGlyph = icon => {
    if (icon === 'spin') return h('span', { className: 'vt-spin' })
    if (icon === 'bars') return h('span', { className: 'vt-bars' }, h('i'), h('i'), h('i'))
    if (icon === 'check') return checkGlyph()
    if (icon === 'alert') return alertGlyph()
    if (icon === 'info') return infoGlyph()
    if (icon === 'phone') return phoneGlyph()
    return h('span', { className: 'vt-dot' })
  }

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
        const previewRef = React.useRef(null)
        const busyRef = React.useRef(false)
        const synthesisDirtyRef = React.useRef(false)
        if (previewRef.current === null) {
          previewRef.current = createVoicePreview({
            getSpeech: () => speechOf() ?? remoteService(ctx, 'voiceSpeech'),
            getCredentials: () => ctx.remote?.credentials,
            callObserver: props.callObserver,
            canStart: () => busyRef.current === false && props.isSaving?.() !== true,
            createAudioContext: props.createAudioContext,
            timeoutMs: props.timeoutMs,
          })
        }
        const preview = previewRef.current
        const [snapshot, setSnapshot] = React.useState(() => preview.getSnapshot())
        const [formState, setFormState] = React.useState(null)
        const [providers, setProviders] = React.useState({ asrProvider: '', ttsProvider: '' })
        const [draft, setDraft] = React.useState({ apiKey: '', appId: '', accessToken: '' })
        const [failure, setFailure] = React.useState('')
        const [note, setNote] = React.useState('')
        const [busy, setBusy] = React.useState(false)
        const [dirtyCount, setDirtyCount] = React.useState(0)
        const formRef = React.useRef(null)

        /**
         * Read the saved form snapshot (not the saved key values) and, for the
         * initial load / a successful save, adopt its provider selection.
         * A failed save keeps the user's draft so they can retry.
         */
        const adoptSavedForm = (currentSnapshot = preview.getSnapshot(), resetProviders = true) => {
          const catalog = currentSnapshot.catalog
          const defaults = {
            asrProvider: catalog?.asrProvider ?? 'deepseek',
            ttsProvider: catalog?.ttsProvider ?? 'deepseek',
          }
          const forms = ctx.get?.('configForms')
          let saved = null
          let snapshotValue = null
          if (forms && catalog?.settingsNamespace) {
            const form = forms.get?.(catalog.settingsNamespace) ?? null
            formRef.current = form
            try { snapshotValue = form?.getSnapshot?.() ?? null } catch { snapshotValue = null }
            setFormState(snapshotValue)
            if (snapshotValue?.status === 'ready' && snapshotValue.value) {
              saved = {
                asrProvider: snapshotValue.value.asrProvider ?? defaults.asrProvider,
                ttsProvider: snapshotValue.value.ttsProvider ?? defaults.ttsProvider,
                speaker: snapshotValue.value.speaker ?? catalog.voice?.speaker ?? '',
              }
            }
          } else {
            setFormState(null)
          }
          if (resetProviders) setProviders(saved ?? defaults)
        }

        /**
         * Re-read the saved form snapshot after a provider update the Host
         * accepted. Keep providers/draft state untouched: anything typed or
         * toggled while the save was in flight is still a local draft.
         */
        const adoptSavedFormBaseline = () => {
          const form = formRef.current
          if (!form?.getSnapshot) return
          const formSnapshot = form.getSnapshot()
          if (formSnapshot) setFormState(formSnapshot)
        }

        React.useEffect(() => {
          let alive = true
          const unsubscribe = preview.subscribe(() => {
            if (alive) setSnapshot(preview.getSnapshot())
          })
          void preview.refresh().then(current => {
            if (alive && current?.catalog) adoptSavedForm(current, true)
          })
          return () => {
            alive = false
            unsubscribe()
            preview.dispose()
          }
        }, [])

        React.useEffect(() => {
          props.onLoadState?.({ status: snapshot.load })
          if (snapshot.load === 'ready') props.onCredentialState?.('configured')
          else if (snapshot.load === 'unconfigured') props.onCredentialState?.('missing')
          else if (snapshot.load === 'unknown') props.onCredentialState?.('unknown')
        }, [snapshot.load])

        const catalog = snapshot.catalog
        const credentials = snapshot.credentials
        const deepseek = credentials === null ? null : credentials.deepseekApiKey?.configured === true
        const apiKeyConfigured = credentials?.apiKey?.configured === true
        const deepseekCredentialRef = typeof catalog?.credentialRefs?.deepseekApiKey === 'string'
          && catalog.credentialRefs.deepseekApiKey.trim() !== ''
          ? catalog.credentialRefs.deepseekApiKey
          : ''
        const savedFormValue = formState?.status === 'ready' ? formState.value : null
        const savedAsrProvider = savedFormValue?.asrProvider ?? catalog?.asrProvider ?? ''
        const savedTtsProvider = savedFormValue?.ttsProvider ?? snapshot.provider ?? ''
        const synthesisDirty = (savedTtsProvider !== '' && providers.ttsProvider !== savedTtsProvider)
          || Boolean(draft.apiKey || draft.appId || draft.accessToken)
        synthesisDirtyRef.current = synthesisDirty

        const save = async () => {
          if (busyRef.current) return { ok: true, total: 0, failures: [] }
          const invalidatingPreview = synthesisDirtyRef.current
          busyRef.current = true
          setBusy(true)
          setNote('')
          setFailure('')
          if (invalidatingPreview) preview.cancelRun()
          const failures = []
          const savedDraft = { apiKey: '', appId: '', accessToken: '' }
          let total = 0
          const failedKeys = []
          let providerSaved = false
          let providerOutcome = 'none'
          const chosen = { asrProvider: providers.asrProvider, ttsProvider: providers.ttsProvider }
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
            // and the choice differs from it; a form that never loaded is not
            // a provider failure.
            const changed = chosen.asrProvider !== savedAsrProvider
              || chosen.ttsProvider !== savedTtsProvider
            if (changed) {
              total += 1
              const form = formRef.current
              let formSnapshot = null
              try { formSnapshot = form?.getSnapshot?.() ?? null } catch { /* an unreadable form is not writable */ }
              const writable = Boolean(form && typeof form.mutate === 'function')
                && formSnapshot?.status === 'ready'
                && typeof formSnapshot?.revision === 'number'
                && formSnapshot.writable !== false
              if (!writable) {
                failures.push(t('厂商', 'provider'))
                providerOutcome = 'blocked'
              } else {
                try {
                  const ops = []
                  if (chosen.asrProvider !== savedAsrProvider) {
                    ops.push({ op: 'set', path: ['asrProvider'], value: chosen.asrProvider })
                  }
                  if (chosen.ttsProvider !== savedTtsProvider) {
                    ops.push({ op: 'set', path: ['ttsProvider'], value: chosen.ttsProvider })
                  }
                  // Use the shared ConfigFormController: it fills in the latest
                  // revision and only accepts this path-level patch after the
                  // Host accepts it. Never pass a revision or write the form.
                  const accepted = await form.mutate(ops)
                  if (accepted === true) {
                    providerSaved = true
                    providerOutcome = 'accepted'
                  } else {
                    failures.push(t('厂商', 'provider'))
                    providerOutcome = 'rejected'
                  }
                } catch {
                  failures.push(t('厂商', 'provider'))
                  providerOutcome = 'error'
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
            }
            // A save that had synthesis-relevant edits invalidates the old
            // result even on failure; keeping a stale "play completed" badge
            // for a newly saved provider would be a false endorsement.
            if (invalidatingPreview) preview.clearResult()
            await preview.refresh()
            const refreshed = preview.getSnapshot()
            if (providerSaved || failures.length === 0) {
              if (refreshed?.catalog) adoptSavedForm(refreshed, false)
              else if (providerSaved) adoptSavedFormBaseline()
            } else if (providerOutcome === 'rejected') {
              // The controller re-reads the authoritative form after a stale
              // revision/rejection. Use that recovered snapshot as the dirty
              // baseline without adopting the rejected draft as saved.
              adoptSavedFormBaseline()
            }
            const result = { ok: failures.length === 0, total, failures }
            props.onSaved?.(result)
            return result
          } catch {
            setFailure(t('保存失败：无法写入语音服务设置，请重试。',
              'Save failed: the speech service settings could not be written. Try again.'))
            if (invalidatingPreview) preview.clearResult()
            try { await preview.refresh() } catch { /* the read state reports it */ }
            const result = { ok: false, total: Math.max(1, total), failures: [t('语音服务', 'Speech service')] }
            props.onSaved?.(result)
            return result
          } finally {
            busyRef.current = false
            setBusy(false)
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
          }, 'DeepSeek'),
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
          const providerChanges = (providers.asrProvider !== savedAsrProvider ? 1 : 0)
            + (providers.ttsProvider !== savedTtsProvider ? 1 : 0)
          const credentialChanges = [draft.apiKey, draft.appId, draft.accessToken].filter(Boolean).length
          const count = providerChanges + credentialChanges
          setDirtyCount(count)
          props.onDirtyChange?.(count)
        })
        React.useEffect(() => {
          if (props.api) props.api.save = save
        })

        const view = previewView(snapshot, { dirty: synthesisDirty, saving: Boolean(props.saving), busy })
        return h('div', { style: { display: 'grid', gap: 12 } },
          // Card 1: voice preview (the old self-check card, reworked in place).
          h('div', { className: 'vt-shell' },
            h('section', { className: 'sp-card vt-card' },
              h('div', { className: 'sp-card-head' },
                h('h3', null, t('语音测试', 'Voice test')),
                h('span', { className: 'sp-card-note' }, t('固定短句 · 不读会话', 'Fixed sentence · no conversation'))),
              h('div', { className: 'sp-check vt-body' },
                h('div', { className: 'sp-check-head vt-head' },
                  h('div', { className: 'sp-check-copy' },
                    h('p', null,
                      t('播放一句测试语音，不用开麦。', 'Play a test sentence without opening the microphone.'),
                      h('br'),
                      t('每次试听会发起一次语音合成请求，费用按服务商规则计算。',
                        'Each preview makes one speech synthesis request; provider billing rules apply.'))),
                  h('button', {
                    type: 'button',
                    className: 'sp-btn primary vt-btn',
                    disabled: view.disabled,
                    onClick: () => { void preview.start() },
                  }, view.button)),
                view.notice
                  ? h('div', { className: 'vt-notice', role: 'note' }, infoGlyph(), h('p', null, view.notice))
                  : null,
                h('div', {
                  className: 'vt-status',
                  'data-kind': view.kind,
                  role: 'status',
                  'aria-live': 'polite',
                },
                  h('span', { className: 'vt-ic', 'aria-hidden': 'true' }, statusGlyph(view.icon)),
                  h('div', { className: 'vt-main' },
                    h('span', { className: 'vt-text' }, view.main),
                    view.sub
                      ? h('p', { className: 'vt-sub' }, view.sub,
                        view.subExtra
                          ? h('span', { className: 'vt-sub-more' }, view.subExtra)
                          : null)
                      : null))
              ))),
          // Card 2: providers and credentials (unchanged).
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
                  title: deepseekCredentialRef
                    ? t(`Harness 设置 → 凭据 → ${deepseekCredentialRef}`,
                      `Harness settings → Credentials → ${deepseekCredentialRef}`)
                    : t('Harness 设置 → 凭据', 'Harness settings → Credentials'),
                  onClick: event => {
                    event.preventDefault()
                    // No stable deep link into the Host credential UI. Copy only
                    // the ref name the catalog actually reported; never invent
                    // one when the read could not confirm it.
                    if (deepseekCredentialRef === '') {
                      props.onHint?.(t('去 Harness 设置 → 凭据查看 DeepSeek 凭据。',
                        'Open Harness settings → Credentials to find the DeepSeek credential.'))
                      return
                    }
                    try {
                      void globalThis.navigator?.clipboard?.writeText?.(deepseekCredentialRef)
                      props.onHint?.(t(`已复制 ${deepseekCredentialRef}，去 Harness 设置 → 凭据粘贴。`,
                        `Copied ${deepseekCredentialRef}; paste it under Harness settings → Credentials.`))
                    } catch {
                      props.onHint?.(t(`去 Harness 设置 → 凭据，填入 ${deepseekCredentialRef}。`,
                        `Open Harness settings → Credentials and fill ${deepseekCredentialRef}.`))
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
