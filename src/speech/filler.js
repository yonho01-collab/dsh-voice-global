/**
 * Placeholder phrases, their cache and the filler timing helpers.
 */
import { trace } from '../shared/debug.js'
import { unwrap } from '../shared/remote.js'
import { t } from '../shared/i18n.js'
import { loadSettings } from '../shared/settings.js'
import { FILLER_MIN_INTERVAL_MS } from '../shared/constants.js'
import { audioCache, rememberPhrase, syncAudioState } from './tts.js'

export async function primePhrase(channel, text) {
        const speech = channel.speech()
        if (speech === null) return
        const key = channel.phraseKey(text)
        if (audioCache.has(key)) return
        const controller = new AbortController()
        channel.primeControllers.add(controller)
        // A provider stream that never ends must not keep priming forever.
        const timeout = setTimeout(() => controller.abort(), 15000)
        const chunks = []
        try {
          const stream = unwrap(speech.synthesize(channel.synthesisRequest(text), controller.signal))
          for await (const chunk of stream) {
            if (chunk?.audio) chunks.push(chunk)
          }
          if (chunks.length > 0) {
            rememberPhrase(key, chunks)
            trace('speech:primed')
          }
        } catch {
          // Priming is best effort.
        } finally {
          clearTimeout(timeout)
          channel.primeControllers.delete(controller)
        }
      }

      /** The short spoken placeholders a call can need before the answer. */

export function fillerPhrases(channel) {
        return [
          t('嗯，我看一下。', 'Mm, let me look.'),
          t('稍等，我看一下。', 'One moment, let me look.'),
          t('好，我想想。', 'Okay, let me think.'),
        ]
      }

      /**
       * Pick the placeholder for this call, rotating between calls.
       * @returns {string} one short phrase.
       */

export function pickFillerPhrase(channel) {
        const phrases = channel.fillerPhrases()
        const phrase = phrases[channel.fillerCursor % phrases.length]
        channel.fillerCursor += 1
        return phrase
      }

      /** The phrase prepared for this call. */

export function fillerText(channel) {
        return channel.fillerPhrase ?? channel.fillerPhrases()[0]
      }

      /**
       * Say something if the model is slow.
       *
       * A phone call cannot go silent for five seconds; a short filler keeps the
       * conversation alive and tells the user the turn was accepted. The phrase
       * was synthesized at call start, so it starts without another round trip.
       */

export function armFiller(channel) {
        channel.clearFiller()
        const settings = channel.settings ?? loadSettings()
        const delay = Number(settings.fillerDelayMs ?? 1500)
        if (!(delay > 0)) return
        channel.fillerTimer = setTimeout(() => {
          channel.fillerTimer = null
          if (!channel.awaiting || channel.replyText !== '' || channel.muted) return
          // Only the first (cold-start) turn gets a placeholder. Later turns
          // are expected to be fast; filling them was what made the call feel
          // mechanical. The interval guard also covers repeated slow turns when
          // this rule is relaxed in the future.
          if (channel.turnIndex > 1) return
          if (Date.now() - channel.lastFillerAt < FILLER_MIN_INTERVAL_MS) return
          channel.lastFillerAt = Date.now()
          trace('filler:sent')
          void channel.speak(channel.fillerText(), 'filler')
        }, delay)
      }

      /**
       * Cancel the pending filler.
       *
       * If the answer starts while the placeholder is still playing, the
       * placeholder is cut: the user wants the answer, not the rest of an
       * acknowledgement booked for a slow model.
       */

export function clearFiller(channel) {
        if (channel.fillerTimer !== null) { clearTimeout(channel.fillerTimer); channel.fillerTimer = null }
        const job = channel.fillerJob
        channel.fillerJob = null
        if (job === null) return
        job.done = true
        job.chunks = []
        try { job.controller.abort() } catch { /* already settled */ }
        // A cached placeholder schedules all of its audio at once, so cut by
        // tag: the answer and any audio from another turn stay intact.
        channel.speaker?.stopTag(job.tag)
        // The placeholder may have been the only audio: drop `filler` from the
        // snapshot at once, and do not leave the call in `speaking` waiting
        // for a first sentence that has not been synthesized yet.
        if (channel.speaker !== null && channel.speaker !== undefined) syncAudioState(channel)
        const index = channel.jobs.indexOf(job)
        if (index >= 0) channel.jobs.splice(index, 1)
        channel.wakeJob(job)
        job.resolve?.()
        trace('filler:cut')
      }

      /** Drive the "waited Ns" counter shown while an answer is pending. */
