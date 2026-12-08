/**
 * Voice selection and the per-request synthesis shape.
 */
import { unwrap } from '../shared/remote.js'
import { t } from '../shared/i18n.js'
import { loadSettings } from '../shared/settings.js'

export function voicePreference(channel) {
        const settings = channel.settings ?? loadSettings()
        const catalog = channel.catalog ?? {}
        const speaker = settings.speaker || catalog.voice?.speaker
        if (!speaker) return null
        const known = Array.isArray(catalog.voices) ? catalog.voices.find(v => v.speaker === speaker) : undefined
        const styles = known?.styles ?? ['natural']
        const style = styles.includes(settings.style) ? settings.style : styles[0]
        return {
          speaker,
          speechRate: Number(settings.speechRate) || 0,
          pitch: Number(settings.pitch) || 0,
          style,
        }
      }

      /** @returns {string} a short inventory of mounted remote namespaces. */

export function remoteSummary(channel) {
        try {
          const namespaces = channel.ctx?.remote?.namespaces
          if (!namespaces) return 'none'
          const names = namespaces instanceof Map ? [...namespaces.keys()] : Object.keys(namespaces)
          const voice = names.filter(name => /voice|speech/i.test(name))
          return `${names.length} 个，语音相关 ${voice.length ? voice.join('/') : '无'}`
        } catch {
          return 'unreadable'
        }
      }

      /**
       * Identity of the current voice selection, so cached audio is never read
       * back in a voice the user switched away from.
       * @returns {string} cache namespace.
       */

export function voiceKey(channel) {
        const catalog = channel.catalog ?? {}
        return JSON.stringify([catalog.ttsProvider ?? '', catalog.sampleRate ?? 0, channel.voicePreference()])
      }

      /**
       * Cache key for one short phrase.
       * @param {string} text - speakable text.
       * @returns {string} cache key.
       */

export function phraseKey(channel, text) {
        return `${channel.voiceKey()}|${text}`
      }

      /**
       * Build one synthesis request for the current voice selection.
       * @param {string} text - speakable text.
       * @returns {object} synthesis request.
       */

export function synthesisRequest(channel, text) {
        const request = { text }
        const voice = channel.voicePreference()
        if (voice !== null) request.voice = voice
        return request
      }

      /**
       * Synthesize a short phrase into the shared cache.
       *
       * Runs at call start, before the user has said anything, so the first
       * filler or greeting is already on hand and the synthesis connection is
       * warm. Best effort: a failure only means the later request pays setup.
       * @param {string} text - phrase to prepare.
       * @returns {Promise<void>} resolves when the phrase is cached or skipped.
       */
