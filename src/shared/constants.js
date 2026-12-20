/**
 * Frozen contract strings of the plugin, in one place.
 *
 * C3 storage keys, C5 workspace title, C6 window events and C7 host slot names
 * are consumed by both halves (Host `index.js` and the Client bundle) and by
 * tests; keeping the literal in one module is what makes "grep for the string"
 * meaningful. Changing a value here is a contract change (REWORK-PLAN §3.1).
 */

/** localStorage keys owned by the plugin (C3). */
export const STORAGE = {
  settings: 'dsh.voice-global.settings',
  window: 'dsh.voice-global.window',
  debug: 'dsh.voice-global.debug',
}

/** Workspace that groups the voice conversations (C5). */
export const VOICE_WORKSPACE_TITLE = '语音频道'

/** Window events the three UI roots use to talk to each other (C6). */
export const BUS_EVENTS = {
  settingsChanged: 'voice-global:settings-changed',
  entryFailed: 'voice-global:entry-failed',
  showWindow: 'voice-global:show-window',
  skinChanged: 'voice-global:skin-changed',
}

/** Host slots this plugin fills (C7). */
export const SLOTS = {
  composer: 'conversation.input.activity',
  sidebar: 'sidebar.session.action',
  settings: 'settings.section',
}

/** Client services the bundle declares it needs (C8). */
export const CLIENT_INJECT = ['slots', 'sessions', 'remote', 'remote.credentials']

/** Prefix for diagnostic labels and remote error messages. */
export const LOG_TAG = 'voice-global'

/** Audio before the detected onset kept in the pre-roll, in ms. */
export const PREROLL_MS = 320
/** How long after the microphone opens the room is measured, in ms. */
export const CALIBRATION_MS = 250
/** Shortest gap between two placeholders within one call, in ms. */
export const FILLER_MIN_INTERVAL_MS = 25000
/** Hard cap for one synthesis request, lowered by the provider catalog. */
export const DEFAULT_MAX_TEXT = 600

/** Fixed sentence for the settings-page voice preview (0.10.3). */
export const VOICE_TEST_TEXT = '你好，这是一段语音测试。'
/** Wall-clock limit for one preview step, in ms. */
export const VOICE_TEST_TIMEOUT_MS = 15000

/** Credential refs the settings page probes (C11). */
export const CREDENTIAL_REFS = {
  deepseekApiKey: 'DEEPSEEK_API_KEY',
  speechApiKey: 'SPEECH_API_KEY',
  speechAppId: 'SPEECH_APP_ID',
  speechAccessToken: 'SPEECH_ACCESS_TOKEN',
}
