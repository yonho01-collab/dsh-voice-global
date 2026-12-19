/**
 * Persisted call preferences (C3/C4): defaults, load, save and the legacy
 * spoken-cap migration. One source for the dock, the settings page and the
 * channel.
 */
import { VOICE_WORKSPACE_TITLE, STORAGE } from './constants.js'
import { trace } from './debug.js'

/**
 * Call preferences owned by this plugin. Defaults mirror the speech plugin's
 * shipped values, so an untouched install behaves exactly like the profile
 * it was installed into; the page lets each of them be overridden.
 */
export const DEFAULT_SETTINGS = {
  hotkey: 'Alt+V',
  sessionTitle: VOICE_WORKSPACE_TITLE,
  // The composer phone button, the entry the retired `voice-call` plugin
  // used to own: one handler in every conversation, and it starts this
  // channel instead of that plugin's per-session call.
  composerEntry: true,
  volume: 1,
  // About 0.9 s: long enough for a natural pause between clauses to stay
  // inside the same turn, short enough not to feel like the call stopped
  // listening. Endpointing only counts silence; no extra timer is added after.
  silenceMs: 900,
  threshold: 0.012,
  minSpeechMs: 200,
  maxUtteranceMs: 14000,
  maxChars: 600,
  // 0 waits for the first complete sentence (a terminator) before speaking,
  // so a piece ending on a comma is never sent to synthesis on its own.
  // A positive value is a user's opt-in eager first piece (old behaviour).
  firstChunkChars: 0,
  // While the end-of-speech timer is still running, recognition can already
  // be asked to transcribe the audio captured so far. If speaking resumes
  // the guess is thrown away; if it does not, the transcript is ready by the
  // time the utterance closes. 0 disables the speculative request.
  prefillSilenceMs: 250,
  // A slow model gets a short spoken placeholder after this long. The clip
  // is synthesized at call start and cached, so the filler itself adds no
  // delay to first sound. It is deliberately rarer than the old 1.5 s:
  // hearing the same acknowledgement every turn felt mechanical. 0 disables.
  fillerDelayMs: 2800,
  // While the agent is thinking or running tools, drop microphone frames so
  // a side conversation cannot interrupt the turn. The mic reopens when the
  // turn ends or when the agent explicitly asks the user something.
  autoMuteWhileThinking: true,
  // auto follows the Host theme (the default: the bar should look like DSH);
  // night / paper force one surface regardless of it.
  skin: 'auto',
  /** 0 speaks the whole reply; a positive number caps it. */
  maxSpokenSentences: 0,
  inputDevice: '',
  // Empty: the voice session uses the normal agent, and the Host's own call
  // prompt (opened through personalAgent.call) supplies the spoken style.
  agentPreset: '',
  /** TTS voice overrides; empty means "use whatever the speech plugin saved". */
  speaker: '',
  speechRate: 0,
  pitch: 0,
  style: 'natural',
}

/**
 * Read the saved call preferences.
 * @returns {object} settings merged over the defaults.
 */
export function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE.settings) ?? '{}')
    const settings = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) }
    // Older builds shipped a default cap of 2 sentences and persisted it on
    // first read. Treat that legacy value as "no cap" so existing users do
    // not keep hearing truncated answers after the default changed.
    if (stored?.spokenCapVersion !== 2 && settings.maxSpokenSentences === 2) {
      settings.maxSpokenSentences = 0
    }
    return settings
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/**
 * Persist a partial settings change.
 * @param {object} patch - fields to replace.
 * @returns {object} the merged settings.
 */
export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch }
  // Mark the spoken cap as user-chosen so the legacy migration leaves it be.
  if ('maxSpokenSentences' in patch) next.spokenCapVersion = 2
  localStorage.setItem(STORAGE.settings, JSON.stringify(next))
  return next
}

/**
 * The raw stored preferences, before defaults are merged in.
 *
 * The pacing prompt must see what the user actually saved: a field that only
 * exists as a default is not a value they chose.
 * @returns {object} stored settings, or an empty object when none.
 */
export function loadStoredSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE.settings) ?? '{}')
    return stored && typeof stored === 'object' ? stored : {}
  } catch {
    return {}
  }
}

/** The two fields the pacing proposal changes. */
export const PACING_DEFAULTS = Object.freeze({ silenceMs: 900, firstChunkChars: 0 })

/**
 * Whether the one-time "new pacing" prompt applies: the user saved exactly
 * the old defaults (400 ms / 10 chars) and has not chosen since.
 * @returns {boolean} true when the prompt should be offered.
 */
export function pacingPromptPending() {
  const stored = loadStoredSettings()
  return stored.silenceMs === 400
    && stored.firstChunkChars === 10
    && stored.pacingChoice === undefined
}

/**
 * "Use the new pacing": change only the two fields, keeping every other
 * stored preference (and every other unsaved draft edit) as it is.
 * @returns {object} settings after the change.
 */
export function acceptPacingDefaults() {
  trace('pacing:choice accepted')
  return saveSettings({ ...PACING_DEFAULTS, pacingChoice: 'accepted' })
}

/**
 * "Keep my settings": record the choice without touching any value.
 * @returns {object} settings after the choice.
 */
export function keepPacing() {
  trace('pacing:choice kept')
  // Only the choice is written: the stored values stay byte-for-byte as they
  // were, even the ones that still equal the old defaults.
  const stored = loadStoredSettings()
  const next = { ...stored, pacingChoice: 'kept' }
  localStorage.setItem(STORAGE.settings, JSON.stringify(next))
  return loadSettings()
}

/**
 * Mark the pacing as manually chosen, so the prompt never returns.
 * @returns {object} settings after the change.
 */
export function markPacingManual() {
  trace('pacing:choice manual')
  return saveSettings({ pacingChoice: 'manual' })
}
