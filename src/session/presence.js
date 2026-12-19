/**
 * Call presence, the reply event window and turn/reply bookkeeping.
 */
import { trace } from '../shared/debug.js'
import { personalHolder, remoteService } from '../shared/remote.js'
import { t } from '../shared/i18n.js'
import { loadSettings } from '../shared/settings.js'
import { DEFAULT_MAX_TEXT } from '../shared/constants.js'
import { activeKind, syncAudioState } from '../speech/tts.js'

export function openPresence(channel, sessionId) {
        const service = personalHolder.service ?? remoteService(channel.ctx, 'personalAgent')
        if (!service || typeof service.call !== 'function' || !sessionId) return
        channel.closePresence()
        const abort = new AbortController()
        channel.presenceAbort = abort
        try {
          const stream = service.call(sessionId, abort.signal)
          channel.presenceStream = stream
          // The first yielded state means the Host has attached the voice
          // context. Submitting a prompt before that raced with setup and the
          // answer sometimes never arrived.
          const ready = Promise.withResolvers()
          void (async () => {
            try {
              for await (const _ of stream) ready.resolve()
            } catch {
              // Ending the call aborts the stream; that is the normal exit.
            } finally {
              ready.resolve()
            }
          })()
          trace('presence:open')
          return Promise.race([
            ready.promise,
            new Promise(resolve => setTimeout(resolve, 2000)),
          ])
        } catch (error) {
          trace(`presence:failed ${String(error?.message ?? error).slice(0, 80)}`)
        }
      }

      /** Close the personal-agent call channel, restoring the normal prompt. */

export function closePresence(channel) {
        try { channel.presenceStream?.dispose?.() } catch { /* already gone */ }
        try { channel.presenceAbort?.abort() } catch { /* already gone */ }
        channel.presenceStream = null
        channel.presenceAbort = null
      }

      /** Abandon whatever is queued or still streaming to the speaker. */

export function trackAgentEvents(channel, entries) {
        for (const entry of entries ?? []) {
          const event = entry?.event
          if (!event?.type) continue
          const key = channel.entryKey(entry)
          if (channel.seenAgentEvents.has(key)) continue
          channel.seenAgentEvents.add(key)
          if (event.type === 'turn/start' || event.type === 'step/start') {
            channel.touchAgent()
            // A step that follows an answered question must mute again; the
            // agent is already active, so touchAgent() alone would not.
            channel.setAutoMuted(true)
          } else if (event.type === 'tool/call') {
            channel.touchAgent()
            const toolName = String(event.data?.name ?? '')
            if (toolName === 'ask_user_question') {
              channel.setAutoMuted(false)
              channel.update({ activity: t('正在等你回答', 'Waiting for your answer') })
            } else {
              channel.update({ activity: channel.activityFromTool(toolName, event.data?.arguments) })
            }
          } else if (event.type === 'turn/end' || event.type === 'turn/failed') {
            channel.endAgentWork()
            channel.update({ activity: '' })
          }
        }
      }

      /** Fold one event-window publication into speakable text. */

export function noteToolCall(channel, data) {
        if (!channel.awaiting) return
        const activity = channel.activityFromTool(String(data?.name ?? ''), data?.arguments)
        channel.update({ activity })
      }

      /** Start or refresh the "agent is working" indicator. */

export function touchAgent(channel) {
        if (channel.agentActive) return
        channel.agentActive = true
        channel.agentSince = Date.now()
        channel.agentClock = setInterval(() => {
          channel.update({ agentMs: Date.now() - channel.agentSince })
        }, 500)
        channel.update({ agentActive: true, agentMs: 0 })
        channel.setAutoMuted(true)
      }

      /** Stop the agent-working indicator and its clock. */

export function endAgentWork(channel) {
        if (channel.agentClock !== null) { clearInterval(channel.agentClock); channel.agentClock = null }
        if (!channel.agentActive) return
        channel.agentActive = false
        channel.autoMuteOverride = false
        channel.setAutoMuted(false)
        channel.update({ agentActive: false, agentMs: 0 })
      }

      /**
       * Track turn/tool events even when this client is not awaiting its own
       * reply: a message typed in the main chat also starts a turn in the same
       * Session, and the call card must show that work instead of a stale
       * "speaking" label.
       * @param {readonly object[]} entries - event-window entries.
       */

export function activityFromTool(channel, name, rawArguments) {
        let args = null
        try { args = rawArguments ? JSON.parse(rawArguments) : null } catch { args = null }
        const path = String(args?.file_path ?? args?.path ?? '')
        const file = path === '' ? '' : path.split('/').pop()
        const labels = {
          write: '正在写文件',
          edit: '正在改文件',
          read: '正在读文件',
          bash: '正在执行命令',
          shell: '正在执行命令',
          grep: '正在查找内容',
          glob: '正在查找文件',
          job_output: '正在等任务结果',
          job_kill: '正在停止任务',
          subagent: '正在等子代理',
          wait_agent: '正在等子代理',
          send_message: '正在联系代理',
          ask_user_question: '正在等你回答',
          preview_page: '正在预览页面',
          look_design: '正在检查页面',
          check_design: '正在检查页面',
          read_image: '正在看图',
          todo_write: '正在整理步骤',
        }
        const label = labels[name] ?? '正在处理'
        const text = file === '' ? label : `${label} ${file}`
        return Array.from(text).length > 26 ? `${Array.from(text).slice(0, 26).join('')}…` : text
      }

      /** Remember what the agent is doing while it runs tools. */

export function onEventWindow(channel) {
        if (channel.binding === null) return
        const snapshot = channel.binding.eventSource.getSnapshot()
        const change = snapshot.change
        if (!change) return
        channel.trackAgentEvents(change.entries ?? (change.entry ? [change.entry] : []))
        // The same entries can be replayed as `append` and again once the
        // attempt settles; remember what was folded so a reply never doubles.
        const fold = (entries, settled) => {
          if (!channel.awaiting) return
          const fresh = (entries ?? []).filter(entry => {
            const id = channel.entryKey(entry)
            if (channel.seenEntries.has(id)) return false
            channel.seenEntries.add(id)
            return true
          })
          channel.consume(fresh, settled)
        }
        if (change.kind === 'append') fold(change.entries, false)
        else if (change.kind === 'settle-assistant') fold(change.entry ? [change.entry] : [], true)
        else if (change.kind === 'replace') fold(change.entries, false)
      }

      /**
       * Read assistant text out of newly arrived entries.
       * @param {readonly object[]} entries - event-window entries.
       * @param {boolean} settled - whether a durable settlement supersedes deltas.
       */

export function consume(channel, entries, settled) {
        if (!channel.awaiting) return
        for (const entry of entries ?? []) {
          if (entry.type === 'transient') {
            const chunk = entry.event?.data?.chunk
            if (!chunk || chunk.type !== 'text-delta') continue
            channel.appendReply(chunk.text, false)
            continue
          }
          const event = entry.event
          if (!event) continue
          if (event.type === 'tool/call') {
            channel.noteToolCall(event.data)
            continue
          }
          if (event.type === 'tool/result') continue
          if (event.type === 'assistant/message') {
            // A window may replay past assistant messages when it is replaced.
            // Only the message of the turn we are waiting for may become speech.
            if (channel.replyText.trim() === '') {
              const text = channel.assistantTextOf(event)
              if (text) channel.appendReply(text, true)
            }
            channel.flushReply()
            channel.awaiting = false
            channel.closeTurn()
            channel.stopWaitClock()
            if (channel.watchdog !== null) { clearTimeout(channel.watchdog); channel.watchdog = null }
            channel.setAutoMuted(false)
            const kind = activeKind(channel)
            const phase = channel.state.phase === 'error'
              ? 'error'
              : (kind === 'answer' && channel.speaker?.playing ? 'speaking' : 'listening')
            channel.update({ phase, activity: '' })
          } else if (event.type === 'turn/end' || event.type === 'turn/failed') {
            // The turn ended without an answer. A filler only fills silence
            // while that turn is alive: stop its timer, in-flight synthesis
            // and scheduled audio so it cannot speak after the turn ended.
            // clearFiller stops by the filler's own tag and never cuts answer
            // audio (this branch can run while a scheduled answer drains).
            channel.clearFiller()
            channel.flushReply()
            // Let a queued next utterance through at once: the turn is over,
            // there is no answer whose tail must still hold the gate.
            channel.closeTurn()
            channel.update({ activity: '' })
          }
        }
        if (settled && channel.speaker?.playing && activeKind(channel) === 'answer') channel.enterSpeaking()
      }

      /**
       * Append streamed text and queue finished sentences for speech.
       * @param {string} text - new text.
       * @param {boolean} flush - treat the text as complete.
       */

export function appendReply(channel, text, flush) {
        if (String(text).trim() !== '') channel.clearFiller()
        if (!text) return
        if (
          channel.turnMarks !== null
          && channel.turnMarks.promptAt !== undefined
          && channel.turnMarks.deltaAt === undefined
        ) {
          channel.turnMarks.deltaAt = Date.now()
        }
        channel.replyText += text
        channel.pending += text
        channel.update({ assistantText: channel.replyText })
        channel.flushSentences(flush)
      }

      /** Drain every complete sentence from the pending buffer. */

export function flushSentences(channel, flush) {
        const settings = channel.settings ?? loadSettings()
        const maxChars = Number(settings.maxChars ?? channel.catalog?.maxTextLength ?? DEFAULT_MAX_TEXT)
        // The reply's first piece may start on a clause so speech begins sooner;
        // every later piece still waits for a full stop.
        const eager = channel.spokenSentences === 0 ? Number(settings.firstChunkChars ?? 0) : 0
        const { sentences, rest } = channel.splitSentences(channel.pending, flush, maxChars, eager)
        channel.pending = rest
        // 0 means "read the whole reply"; a positive cap is an opt-in limit for
        // callers who would rather stop after a few sentences.
        const cap = Number(settings.maxSpokenSentences ?? 0)
        const budget = cap > 0 ? cap : Infinity
        for (const sentence of sentences) {
          const clean = channel.speakableSentence(sentence)
          if (clean === '') continue
          // A barge-in abandoned this answer: the text stays on screen but its
          // remaining sentences must not be voiced.
          if (channel.muted) continue
          // A phone call should not read an essay aloud: once the spoken budget
          // is spent the rest stays visible in the panel but is not spoken.
          if (channel.spokenSentences >= budget) {
            if (!channel.spokenOverflow) {
              channel.spokenOverflow = true
              channel.update({ truncated: true })
            }
            continue
          }
          channel.spokenSentences += 1
          // First complete sentence of the turn: ready for synthesis with no
          // extra wait. Only the length is traced, never the text.
          const marks = channel.turnMarks
          if (marks !== null && marks !== undefined && marks.sentenceAt === undefined) {
            marks.sentenceAt = Date.now()
            trace(`sentence:first-ready ${Array.from(clean).length}`)
          }
          void channel.speak(clean, 'answer')
        }
      }

      /** Speak whatever is left, then mark the turn idle. */

export function flushReply(channel) {
        channel.flushSentences(true)
        channel.awaiting = false
        channel.stopWaitClock()
        if (channel.watchdog !== null) { clearTimeout(channel.watchdog); channel.watchdog = null }
        // A reported speech failure must not be painted over by the reply
        // finishing; only the audio actually still queued keeps `speaking`.
        if (channel.state.phase === 'error') return
        if (!channel.speaker?.playing && activeKind(channel) === '') channel.update({ phase: 'listening' })
      }

      /**
       * Queue one sentence for synthesis and playback.
       * @param {string} text - sentence to speak.
       * @param {'answer'|'filler'} [kind] - answer audio updates the latency
       *   readout; filler audio does not.
       * @returns {Promise<void>} resolves when this sentence played or was cut.
       */

export function markFirstAudio(channel) {
        const marks = channel.turnMarks
        if (marks === null || marks.audioAt !== undefined) return
        marks.audioAt = Date.now()
        const total = marks.audioAt - marks.endAt
        channel.firstResponseMs = total
        const latency = {
          total,
          asr: marks.asrAt !== undefined ? Math.max(0, marks.asrAt - marks.endAt) : null,
          model: marks.promptAt !== undefined && marks.deltaAt !== undefined
            ? Math.max(0, marks.deltaAt - marks.promptAt)
            : null,
          tts: marks.deltaAt !== undefined ? Math.max(0, marks.audioAt - marks.deltaAt) : null,
        }
        trace(`latency:first-audio ${total}ms (asr ${latency.asr ?? '—'} / model ${latency.model ?? '—'} / tts ${latency.tts ?? '—'})`)
        channel.update({ firstResponseMs: total, latency })
      }

      /** Watch the playback queue until it empties, then publish `listening`. */

export function scheduleSettle(channel) {
        if (channel.settleTimer !== null) return
        // `Speaker.onIdle` settles the moment the last source ends; this slower
        // poll only covers a dropped end event, so it never delays the state.
        channel.settleTimer = setInterval(() => {
          channel.settlePlayback()
          if (channel.state.phase !== 'speaking' || channel.speaker === null) {
            clearInterval(channel.settleTimer)
            channel.settleTimer = null
          }
        }, 400)
      }

      /**
       * The assistant's own voice starts. Auto-mute steps aside for the whole
       * playback so the user can barge in; a turn/step/tool event arms it again.
       */

export function enterSpeaking(channel) {
        if (channel.autoMuted) channel.setAutoMuted(false)
        channel.update({ phase: 'speaking' })
      }

      /**
       * Leave `speaking` once the queue has drained; idempotent and safe to
       * call from a timer, since the queue can run dry after the last promise
       * has already settled.
       */

export function settlePlayback(channel) {
        // Reconcile the visible kind first; with nothing scheduled while the
        // answer is still pending, the call goes back to `thinking` (D-6).
        if (channel.speaker !== null && channel.speaker !== undefined) syncAudioState(channel)
        if (channel.awaiting) return
        if (channel.speaker?.playing) return
        if (channel.state.phase === 'speaking') channel.update({ phase: 'listening' })
      }

      /** Close the current utterance and send it for recognition. */

export function startWaitClock(channel) {
        channel.stopWaitClock()
        const startedAt = Date.now()
        channel.waitTimer = setInterval(() => {
          channel.update({ waitedMs: Date.now() - startedAt })
        }, 200)
      }

      /** Stop the pending-answer counter. */

export function stopWaitClock(channel) {
        if (channel.waitTimer !== null) { clearInterval(channel.waitTimer); channel.waitTimer = null }
      }

      /**
       * A short tick the moment the utterance is closed.
       *
       * Silence after speaking is what makes a call feel dead; a 40 ms blip
       * confirms the utterance was captured before recognition has answered.
       */

export function startCallClock(channel) {
        channel.stopCallClock()
        channel.durationStartedAt = Date.now()
        channel.durationSec = 0
        channel.update({ duration: 0 })
        channel.durationTimer = setInterval(() => {
          channel.durationSec = Math.floor((Date.now() - channel.durationStartedAt) / 1000)
          channel.update({ duration: channel.durationSec })
        }, 1000)
      }

      /** Stop the call timer and keep the last elapsed value. */

export function stopCallClock(channel) {
        if (channel.durationTimer !== null) { clearInterval(channel.durationTimer); channel.durationTimer = null }
      }

      /**
       * Start a call.
       *
       * The microphone is opened first and alone: that is the leg the user
       * waits on before they can say anything. The speech catalog and the
       * dedicated session are independent, so they run in the background and
       * the dock switches to `listening` the moment the microphone is live.
       * A slow session therefore costs nothing to the first sentence.
       */
      /**
       * Dial.
       * @param {{selfSessionId?: string}} [options] - target mode. An empty
       *   target dials the global channel: a fresh timestamped Session inside
       *   the 语音频道 folder. A target binds the call to that existing
       *   conversation, and every turn then lands in its own transcript.
       * @returns {Promise<void>} resolves once dialling settles.
       */

export async function withDeadline(channel, promise, ms, fallback) {
        let timer = null
        try {
          return await Promise.race([
            promise,
            new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms) }),
          ])
        } finally {
          if (timer !== null) clearTimeout(timer)
        }
      }

      /**
       * Claim the right to own the next turn.
       *
       * Utterances are recognized in parallel, but only one may reset the turn
       * state and submit after the previous answer settles.
       * @returns {{ wait: Promise<void>, release: () => void }} the slot.
       */

export function acquireSubmit(channel) {
        let release = () => {}
        const done = new Promise(resolve => { release = resolve })
        const wait = channel.submitTail
        channel.submitTail = done
        return { wait, release }
      }

      /** Mark the active turn finished and let a queued utterance start. */

export function closeTurn(channel) {
        channel.turnOpen = false
        // A watchdog belongs to the turn that armed it; a timer left over from
        // an older turn used to fire during a later one and cut its speech.
        if (channel.watchdog !== null) { clearTimeout(channel.watchdog); channel.watchdog = null }
        const release = channel.turnRelease
        channel.turnRelease = null
        if (typeof release === 'function') release()
      }

      /** Fail the current turn if the reply never arrives. */

export function armWatchdog(channel) {
        // `session.prompt()` can resolve after a fast reply has already
        // settled; arming here would leave a timer that fires into a later,
        // unrelated turn.
        if (!channel.awaiting) return
        if (channel.watchdog !== null) clearTimeout(channel.watchdog)
        channel.watchdog = setTimeout(() => {
          // `awaiting` is already false once the reply has been spoken; a
          // synthesizer that stalls while audio is queued would otherwise leave
          // the call stuck on "speaking" forever.
          channel.awaiting = false
          channel.closeTurn()
          channel.cutSpeech()
          channel.update({ phase: 'listening', error: t('回复超时', 'Reply timed out') })
        }, 120000)
      }

      /**
       * Human activity label for a tool call, so a long task never looks frozen.
       * @param {string} name - tool name.
       * @param {string} [rawArguments] - serialized arguments.
       * @returns {string} short Chinese activity label.
       */
