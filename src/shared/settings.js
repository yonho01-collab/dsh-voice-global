/**
 * Persisted call preferences (C3/C4): defaults, load, save and the legacy
 * spoken-cap migration. One source for the dock, the settings page and the
 * channel.
 */
import { VOICE_WORKSPACE_TITLE, STORAGE } from './constants.js'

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
  // Short enough to feel responsive, long enough not to cut a hesitation.
  silenceMs: 400,
  threshold: 0.012,
  minSpeechMs: 200,
  maxUtteranceMs: 14000,
  maxChars: 600,
  // A voice reply can start on its first clause instead of its first full
  // stop. The comma cut usually sends the first synthesis request a second
  // earlier, which is most of the delay a listener notices. 0 waits for the
  // punctuation, the old behaviour.
  firstChunkChars: 10,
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
