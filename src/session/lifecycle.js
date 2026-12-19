/**
 * Session lifecycle: the dedicated 语音频道 Session, conversation-bound calls,
 * workspace resolution, titles and teardown.
 *
 * Methods take the live channel first, the same pattern as speech/tts.js, so
 * the channel keeps only state and the public API.
 */
import { VOICE_WORKSPACE_TITLE } from '../shared/constants.js'
import { CALIBRATION_MS } from '../shared/constants.js'
import { loadSettings } from '../shared/settings.js'
import { unwrap } from '../shared/remote.js'
import { Speaker } from '../audio/speaker.js'
import { describeFailure } from '../shared/errors.js'
import { trace } from '../shared/debug.js'
import { t } from '../shared/i18n.js'

      /**
       * End the call and release every resource.
       * @param {boolean} keepState - keep the current error/labels instead of resetting.
       */
      export async function stop(channel, keepState, keepSession) {
        // Anything still in flight belongs to the call that just ended.
        channel.generation.next()
        try { channel.asrAbort?.abort() } catch { /* already settled */ }
        channel.asrAbort = null
        channel.recording = false
        channel.utterance = []
        channel.preroll = []
        channel.dropSpeculation('stop')
        channel.cutSpeech()
        channel.muted = false
        // Without this the abandoned turn's promise never resolves, and the
        // next call waits out the 8 s race timeout before it can prompt.
        channel.closeTurn()
        channel.turnTail = Promise.resolve()
        channel.turnRelease = null
        channel.interrupted = false
        channel.submitTail = Promise.resolve()
        for (const controller of channel.primeControllers) {
          try { controller.abort() } catch { /* already settled */ }
        }
        channel.primeControllers.clear()
        if (channel.watchdog !== null) { clearTimeout(channel.watchdog); channel.watchdog = null }
        if (channel.settleTimer !== null) { clearInterval(channel.settleTimer); channel.settleTimer = null }
        channel.stopCallClock()
        channel.stopWaitClock()
        channel.clearFiller()
        channel.fillerJob = null
        channel.closePresence()
        channel.stream?.getTracks().forEach(track => track.stop())
        channel.stream = null
        if (channel.processor !== null) {
          channel.processor.onaudioprocess = null
          try { channel.processor.disconnect() } catch { /* detached */ }
          channel.processor = null
        }
        if (channel.source !== null) { try { channel.source.disconnect() } catch { /* detached */ } channel.source = null }
        if (channel.sink != null) { try { channel.sink.disconnect() } catch { /* detached */ } channel.sink = null }
        channel.speaker?.dispose()
        channel.speaker = null
        if (!keepSession) {
          // Only a global call owns its Session title; a conversation call is a
          // guest in someone else's Session and must leave its name alone.
          if (channel.titleSummary !== '' && channel.binding !== null && channel.targetSessionId === null) {
            // Renaming is cosmetic and must never hold the call open: a
            // conversation-scoped call renames the Session the UI is also
            // using, and a slow round trip there used to strand `stop()` before
            // the idle transition, leaving the panel running forever.
            try {
              await Promise.race([
                channel.binding.session.rename(sessionTitleForNow(channel)),
                new Promise(resolve => setTimeout(resolve, 800)),
              ])
            } catch { /* cosmetic */ }
          }
          if (channel.unsubscribeWindow !== null) { channel.unsubscribeWindow(); channel.unsubscribeWindow = null }
          if (channel.reference !== null) { try { channel.reference.release() } catch { /* released */ } channel.reference = null }
          channel.binding = null
          channel.sessionPromise = null
        }
        channel.awaiting = false
        channel.replyText = ''
        channel.pending = ''
        channel.speculation = null
        if (keepState) return
        channel.endAgentWork()
        channel.update({ phase: 'idle', level: 0, error: null, activity: '', agentActive: false, agentMs: 0 })
      }

      /** Create or reopen the dedicated voice session and watch its replies. */
      export async function resolveVoiceWorkspace(channel) {
        if (channel.voiceWorkspaceId !== null) return channel.voiceWorkspaceId
        let list = null
        try {
          // Optional service: read it at call time instead of making it a hard
          // activation dependency, so a profile without the Workspace UI still
          // gets the call feature (sessions then fall back to the default
          // Workspace). `get` also covers contexts that expose services lazily.
          const workspaces = channel.ctx.get?.('workspaces') ?? channel.ctx.workspaces ?? null
          list = workspaces?.list ?? null
        } catch {
          list = null
        }
        if (list === null || typeof list.getSnapshot !== 'function') {
          trace('workspace:unavailable')
          return null
        }
        const deadline = Date.now() + 2500
        for (;;) {
          const snapshot = list.getSnapshot()
          if (snapshot?.phase === 'ready') {
            const items = Array.isArray(snapshot.items) ? snapshot.items : []
            const found = items.find(item => item.title === VOICE_WORKSPACE_TITLE)
              ?? items.find(item => String(item.path ?? '').endsWith(`/${VOICE_WORKSPACE_TITLE}`))
            if (found) {
              channel.voiceWorkspaceId = found.workspaceId
              trace('workspace:found')
              return found.workspaceId
            }
            trace('workspace:missing')
            return null
          }
          if (Date.now() >= deadline) {
            trace('workspace:pending')
            return null
          }
          await new Promise(resolve => setTimeout(resolve, 120))
        }
      }

      /**
       * Time prefix for this call's Session title.
       * @returns {string} e.g. `12-06 18:21`.
       */
      export function titleStamp(channel) {
        if (channel.sessionStamp) return channel.sessionStamp
        const now = new Date()
        const pad = value => String(value).padStart(2, '0')
        return `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
      }

      /**
       * Session title: time first, then a short topic once the user has spoken.
       * @param {string} [summary] - optional topic overriding the stored one.
       * @returns {string} e.g. `12-06 18:21 · 语音频道` or `12-06 18:21 · 优化插件界面`.
       */
      export function sessionTitleForNow(channel, summary = '') {
        const base = channel.settings?.sessionTitle || t(VOICE_WORKSPACE_TITLE, 'Voice channel')
        const topic = String(summary || channel.titleSummary || base).replace(/\s+/g, ' ').trim()
        return `${titleStamp(channel)} · ${topic}`
      }

      /**
       * Keep the call title readable: drop fillers/punctuation and cap it.
       * @param {string} text - recognized first utterance.
       * @returns {string} short topic, possibly empty.
       */
      export function topicFromUtterance(channel, text) {
        let value = String(text ?? '').replace(/[。！？!?，,、；;：:\s]+/g, ' ').trim()
        value = value.replace(/^(嗯|啊|哦|喂|你好|那个|就是|麻烦)[\s,，]*/u, '').trim()
        if (value === '') return ''
        const chars = Array.from(value)
        return chars.length > 22 ? `${chars.slice(0, 22).join('').trim()}…` : value
      }

      /**
       * Rename the current Session after its first utterance: time + topic.
       * @param {string} text - recognized user text.
       */
      export function titleFromUtterance(channel, text) {
        if (channel.titleSummary !== '' || channel.binding === null) return
        const summary = channel.topicFromUtterance(text)
        if (summary === '') return
        channel.titleSummary = summary
        channel.voiceSessionTitle = channel.sessionTitleForNow()
        try {
          void channel.binding.session.rename(channel.voiceSessionTitle).catch(() => {})
        } catch { /* title is cosmetic */ }
      }

      /**
       * Create one timestamped Session for this call.
       *
       * Every call gets its own Session, so the sidebar's 语音频道 folder is a
       * chronological history: open any row to read that call's transcript.
       * The microphone is already live when this runs; the first utterance
       * waits on `openSessionOnce`, not on the microphone.
       * @param {number} generation - call identity captured at start.
       */
      export async function openSession(channel, token = channel.generation.currentToken()) {
        const sessions = channel.ctx.sessions
        // Everything below can await a host round trip. If the call was hung up
        // in the meantime this open belongs to nobody: never install its
        // binding, presence or subscription on the idle channel.
        const stale = () => token.isStale()
        // A conversation call reuses the conversation that clicked the phone.
        // Nothing is created and nothing is filed under 语音频道: the turns land
        // in that Session's own transcript, next to whatever else is there.
        if (channel.targetSessionId !== null) {
          await channel.attachSession(channel.targetSessionId, token)
          return
        }
        const preset = channel.settings?.agentPreset || ''
        const workspaceId = await channel.resolveVoiceWorkspace()
        if (stale()) return
        const target = workspaceId === null ? {} : { workspaceId }
        let id
        if (preset) {
          try {
            id = await sessions.create({ ...target, agentPreset: preset })
          } catch (error) {
            // A profile without this preset must still be able to call; the
            // voice session then runs whatever the default preset is.
            trace(`session:preset-unsupported ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`)
            channel.update({ presetMissing: true })
            id = await sessions.create(target)
          }
        } else {
          id = await sessions.create(target)
        }
        if (stale()) return
        await channel.attachSession(id, token, true)
      }

      /**
       * Bind the call to one Session and put it on the Host's call channel.
       *
       * Shared by both targets so a conversation call and a global call behave
       * identically from here on: same presence stream, same reply window, same
       * teardown.
       * @param {string} id - Session id to talk in.
       * @param {number} generation - call identity captured at start.
       * @param {() => boolean} stale - whether the call ended meanwhile.
       * @param {boolean} [rename] - retitle the Session for the call history.
       *   A conversation keeps the title its owner gave it.
       * @returns {Promise<void>} resolves once the binding is installed.
       */
      export async function attachSession(channel, id, token, rename = false) {
        const sessions = channel.ctx.sessions
        let reference = null
        try {
          reference = sessions.retain(id, { source: 'voice-global' })
          await reference.ready
        } catch (error) {
          trace(`session:retain-failed ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`)
          reference = null
        }
        if (token.isStale() || reference === null || !reference.binding) {
          if (reference !== null) { try { reference.release() } catch { /* released */ } }
          if (!token.isStale()) {
            trace('session:no-binding')
            throw new Error(t('语音会话没有就绪，请点重试', 'The voice session did not become ready; retry'))
          }
          return
        }
        if (rename) {
          channel.sessionStamp = channel.titleStamp()
          channel.titleSummary = ''
          channel.voiceSessionTitle = channel.sessionTitleForNow()
          try {
            await reference.binding.session.rename(channel.voiceSessionTitle)
          } catch {
            // The title is a convenience for the history list, never a blocker.
          }
          if (token.isStale()) { try { reference.release() } catch { /* released */ } return }
        }
        channel.reference = reference
        channel.binding = reference.binding
        await channel.openPresence(id)
        if (token.isStale()) {
          channel.closePresence()
          channel.binding = null
          if (channel.reference !== null) { try { channel.reference.release() } catch { /* released */ } channel.reference = null }
          return
        }
        channel.update({ sessionId: id })
        channel.unsubscribeWindow = channel.binding.eventSource.subscribe(() => { channel.onEventWindow() })
      }

      /**
       * Open the dedicated session once per call.
       *
       * Call start runs this while the microphone is still being granted; the
       * first utterance awaits the same promise instead of racing a second
       * `openSession`, which used to create duplicate sessions under load.
       * @returns {Promise<void>} resolves once the binding is usable.
       */
      export function openSessionOnce(channel, token = channel.generation.currentToken()) {
        if (channel.sessionPromise === null) {
          channel.sessionPromise = channel.openSession(token).catch(error => {
            channel.sessionPromise = null
            throw error
          })
        }
        return channel.sessionPromise
      }

      /** Open the microphone and start the utterance state machine. */

export async function start(channel, options = {}) {
        if (channel.state.phase !== 'idle' && channel.state.phase !== 'error') return
        const token = channel.generation.next()
        // The target is fixed for the whole call: a conversation call must never
        // leak turns into 语音频道, and vice versa.
        channel.targetSessionId = typeof options.selfSessionId === 'string' && options.selfSessionId !== ''
          ? options.selfSessionId
          : null
        channel.settings = loadSettings()
        // Every call starts by measuring the room again: the laptop may have
        // moved from a quiet desk to a café since the last one.
        channel.endpoint.reset()
        channel.calibrateUntil = 0
        channel.micMuted = false
        channel.autoMuted = false
        channel.autoMuteOverride = false
        channel.speakerMuted = false
        channel.unmutedVolume = Number(channel.settings.volume) || 1
        channel.speaker = new Speaker(channel.unmutedVolume)
        channel.speaker.onIdle = () => channel.settlePlayback()
        channel.fillerPhrase = null
        channel.lastFillerAt = 0
        channel.turnIndex = 0
        channel.ttsFailureReported = false
        channel.sessionStamp = ''
        channel.titleSummary = ''
        channel.update({
          phase: 'starting', error: null, userText: '', assistantText: '', recording: false,
          stage: '', waitedMs: 0, activity: '', agentActive: false, agentMs: 0, firstResponseMs: 0, latency: null,
          micMuted: false, autoMuted: false, speakerMuted: false, speakingKind: '',
        })
        // Microphone first: permission can take a second on its own.
        try {
          if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            throw new Error(t('这个界面拿不到麦克风：请用桌面端或 HTTPS 打开', 'Microphone unavailable: use the desktop app or an HTTPS origin'))
          }
          await channel.openMicrophone()
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          const friendly = name === 'NotAllowedError'
            ? new Error(t(
              '麦克风没有授权：打开「系统设置 → 隐私与安全性 → 麦克风」，勾选 DeepSeek Harness，然后点重试',
              'Microphone not allowed: enable DeepSeek Harness under System Settings → Privacy & Security → Microphone, then retry',
            ))
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? new Error(t(
                '没找到可用的麦克风：检查设备连接，或在设置 → 语音频道里换成系统默认',
                'No microphone found: check the device, or pick System default under Settings → Voice channel',
              ))
              : error
          channel.report('microphone', friendly)
          // A microphone failure must not tear down a session we already hold:
          // keeping it lets the next attempt skip session creation.
          await channel.stop(true, channel.binding !== null)
          return
        }
        // Hanging up while the permission prompt was open: the microphone is
        // live, but this call is gone. Release it instead of booking a stream
        // onto a stopped channel.
        if (token.isStale()) {
          channel.stream?.getTracks().forEach(track => track.stop())
          channel.stream = null
          return
        }
        // Start measuring the room only now: before the stream is live the
        // analyser sees nothing, and a speech detector with no baseline is
        // exactly what opened junk turns in a noisy room.
        channel.calibrateUntil = Date.now() + CALIBRATION_MS
        channel.startCallClock()
        channel.update({ phase: 'listening' })

        // Recognition/synthesis and the session open behind a live microphone.
        const speechLeg = (async () => {
          const speech = channel.speech() ?? await channel.waitForSpeech(3000)
          if (speech === null) {
            // Nothing mounted: this is not a provider failure. The message is
            // the user-visible text, so it says what to do and nothing about
            // the internal namespace inventory. The card still hides all
            // microphone advice for this code.
            const error = new Error(t(
              '等了 3 秒仍没有语音服务。到设置 → 插件确认语音频道已启用，再重试这次通话。',
              'No speech service appeared after 3 s. In Settings → Plugins, make sure the voice channel is enabled, then retry the call.',
            ))
            error.code = 'speech-not-mounted'
            error.details = { stage: 'speech', waitedMs: 3000 }
            throw error
          }
          let next
          try {
            next = unwrap(await speech.catalog(new AbortController().signal))
          } catch (error) {
            // The service is mounted but could not describe itself. Keep the
            // structured code/details so the reason is readable in the card,
            // and add where it happened without any stack or credential.
            const failure = error instanceof Error ? error : new Error(String(error))
            failure.details = { ...(failure.details ?? failure.data ?? {}), at: 'catalog' }
              throw failure
            }
            channel.catalog = next
            return speech
          })()

        const sessionLeg = channel.openSessionOnce(token)
        // The session leg is awaited below; mark it handled in the meantime so
        // a fast failure is not reported as an unhandled rejection.
        sessionLeg.catch(() => {})

        try {
          await speechLeg
        } catch (error) {
          if (token.isStale()) return
          channel.report('speech', error)
          await channel.stop(true, false)
          return
        }
        if (token.isStale()) return
        // Warm the cached filler while the user says their first sentence. The
        // phrase rotates between calls, so consecutive calls do not open with
        // the same recorded acknowledgement.
        channel.fillerPhrase = channel.pickFillerPhrase()
        void channel.primePhrase(channel.fillerText())
        try {
          await sessionLeg
        } catch (error) {
          if (token.isStale()) return
          channel.report('session', error)
          await channel.stop(true, false)
        }
      }

      /**
       * Publish a stage-tagged failure and keep the detail in the console.
       * @param {string} stage - pipeline stage that failed.
       * @param {unknown} error - thrown value.
       */

export function report(channel, stage, error) {
  console.error(`[voice-global] ${stage} failed`, error)
  const failure = describeFailure(stage, error)
  // `invalid-request` is a caller bug: log it, never show it as a user error.
  if (failure === null) return
  channel.update({ phase: 'error', error: failure })
}

      /**
       * Resolve the dedicated Workspace the Host prepared for call history.
       *
       * The Host half creates and registers a `语音频道` workspace at startup.
       * Its list can still be loading when the first call begins, so wait a
       * moment before falling back to the active Workspace.
       * @returns {Promise<string | null>} the Workspace id, or null when absent.
       */
