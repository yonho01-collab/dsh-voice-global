/**
 * Recognition: speculative requests and the full transcription of one turn.
 */
import { trace } from '../shared/debug.js'
import { t } from '../shared/i18n.js'
import { unwrap } from '../shared/remote.js'
import { wavOfFrames } from '../audio/context.js'

export async function recognize(channel, wavBase64, speculative = null) {
        const token = channel.generation.currentToken()
        const speech = channel.speech()
        if (speech === null) {
          channel.update({ phase: 'listening' })
          return
        }
        // Two distinct waits: recognition, then the model. Showing which one is
        // running is the difference between "it heard me" and "is it stuck?".
        channel.update({ phase: 'thinking', stage: 'transcribing', sentAt: 0, waitedMs: 0 })
        channel.startWaitClock()
        const marks = channel.turnMarks ?? (channel.turnMarks = { endAt: Date.now() })
        // Recognition does not depend on the session, so start it while the
        // session is still opening. On the first turn the session can take a
        // second (retain, create, personalAgent.call), and waiting for it
        // before the recognizer used to add that whole time to the first
        // answer. Only submitting the prompt needs the binding.
        const transcription = (async () => {
          let text = ''
          if (speculative !== null) {
            // Started while the endpoint timer was still counting down; at this
            // point it has had the whole silence window as a head start. A
            // recognizer that never answers must not leave the card in
            // `thinking` forever: the deadline falls back to a fresh request.
            text = await channel.withDeadline(speculative.promise, 10000, '')
          }
          if (text === '') {
            marks.asrStart = Date.now()
            const controller = new AbortController()
            channel.asrAbort = controller
            const abort = setTimeout(() => controller.abort(), 12000)
            try {
              const result = unwrap(await channel.withDeadline(
                speech.transcribe({ wavBase64 }, controller.signal),
                12000,
                { value: { text: '' } },
              ))
              text = String(result?.text ?? '').trim()
            } finally {
              clearTimeout(abort)
              channel.asrAbort = null
            }
          }
          marks.asrAt = Date.now()
          return text
        })()
        // A session failure returns below without awaiting this promise; do not
        // let its rejection surface as an unhandled one.
        transcription.catch(() => {})
        if (channel.binding === null) {
          try {
            await channel.openSessionOnce(token)
          } catch (error) {
            if (token.isStale()) return
            channel.report('session', error)
            channel.update({ phase: 'listening' })
            return
          }
          // Hanging up while the session was opening: this turn is gone.
          if (token.isStale()) return
          if (channel.binding === null) {
            channel.update({ phase: 'listening' })
            return
          }
        }
        try {
          const text = await transcription
          channel.asrAbort = null
          // The call ended while the recognizer was running. Updating state
          // here used to bring a hung-up card back to `listening`, which then
          // made the next start() a no-op.
          if (token.isStale()) return
          if (text === '') {
            channel.update({ phase: 'listening' })
            return
          }
          channel.update({ userText: text, assistantText: '', stage: 'queued' })
          channel.titleFromUtterance(text)
          // Only one utterance may claim the next turn. Two recognitions that
          // waited on the same old turn otherwise resume together, and the
          // second closes the turn the first just opened before both prompt.
          const slot = channel.acquireSubmit()
          try {
            await slot.wait
            if (token.isStale()) return
            // Speech arriving while the previous answer is still streaming must
            // not seed a second turn: the old reply would land in the new one.
            // Let the old turn settle first; while it does, `muted` keeps the
            // old tail from being spoken and its text belongs to the old turn.
            let turnWait = null
            const turnTimeout = new Promise(resolve => { turnWait = setTimeout(resolve, 8000) })
            await Promise.race([channel.turnTail, turnTimeout])
            if (turnWait !== null) clearTimeout(turnWait)
            if (token.isStale()) return
            channel.closeTurn()
            channel.awaiting = true
            channel.muted = false
            channel.replyText = ''
            channel.pending = ''
            channel.seenEntries = new Set()
            channel.spokenSentences = 0
            channel.spokenOverflow = false
            channel.update({ truncated: false })
            channel.turnTail = new Promise(resolve => { channel.turnRelease = resolve })
            channel.turnOpen = true
            const mode = channel.interrupted && channel.awaiting ? 'steer' : 'queue'
            channel.interrupted = false
            marks.deltaAt = undefined
            marks.promptAt = Date.now()
            trace(`prompt:${mode}`)
            channel.update({ stage: 'sent', sentAt: Date.now() })
            channel.turnIndex += 1
            // Mute before the prompt goes out, not only when the turn/start
            // event arrives: the event feed can lag on a cold session.
            channel.autoMuteOverride = false
            channel.setAutoMuted(true)
            channel.armFiller()
            await channel.binding.session.prompt([{ type: 'text', text }], mode)
            channel.armWatchdog()
          } finally {
            slot.release()
          }
        } catch (error) {
          channel.asrAbort = null
          if (token.isStale()) return
          channel.stopWaitClock()
          channel.awaiting = false
          channel.turnOpen = false
          channel.clearFiller()
          // A failed submission must not leave the next utterance waiting on a
          // turn that will never settle.
          channel.closeTurn()
          channel.update({ phase: 'listening', error: error instanceof Error ? error.message : String(error) })
        }
      }

      /**
       * Await a promise with a deadline, falling back instead of hanging.
       * @param {Promise<any>} promise - work to wait for.
       * @param {number} ms - deadline.
       * @param {any} fallback - value returned when the deadline wins.
       * @returns {Promise<any>} the result or the fallback.
       */

export function maybeSpeculate(channel, settings) {
        const prefill = Number(settings.prefillSilenceMs ?? 250)
        if (!(prefill > 0)) return
        if (channel.speculation !== null) return
        if (channel.speculationCount >= 2) return
        if (channel.endpoint.silentMs < prefill) return
        // Too short to be a sentence: the round trip would mostly be wasted.
        const voiced = channel.endpoint.elapsedMs - channel.endpoint.silentMs
        if (voiced < 320) return
        if (channel.utterance.length === 0) return
        const speech = channel.speech()
        if (speech === null) return
        const controller = new AbortController()
        // Snapshot the frames: capture keeps appending to the live array.
        const frames = channel.utterance.slice()
        const startedAt = Date.now()
        const promise = (async () => {
          try {
            const result = unwrap(await speech.transcribe({ wavBase64: wavOfFrames(frames, channel.deviceRate || 48000) }, controller.signal))
            const text = String(result?.text ?? '').trim()
            trace(`asr:speculated ${Date.now() - startedAt}ms ${text ? 'hit' : 'empty'}`)
            return text
          } catch {
            return ''
          }
        })()
        channel.speculation = { controller, promise, startedAt }
        channel.speculationCount += 1
        trace(`asr:speculate ${Math.round(voiced)}ms`)
      }

      /**
       * Invalidate the provisional transcript, cancelling its request.
       * @param {string} reason - why it was dropped, for the trace.
       */

export function dropSpeculation(channel, reason) {
        const speculation = channel.speculation
        if (speculation === null) return
        channel.speculation = null
        try { speculation.controller.abort() } catch { /* already settled */ }
        trace(`asr:speculation-drop ${reason}`)
      }

      /**
       * Record the moment the answer's first audio is scheduled.
       *
       * Numbers are kept per turn so the dock can show where the delay went
       * instead of only how long it felt.
       */
