/**
 * Debug trace, gated by the `dsh.voice-global.debug` localStorage flag.
 *
 * The flag is a contract key (C3); the trace itself is diagnostic only.
 */
import { LOG_TAG, STORAGE } from './constants.js'

/**
 * Append one diagnostic line when the debug flag is on.
 * @param {string} message - what happened.
 */
export function trace(message) {
  if (globalThis.localStorage?.getItem(STORAGE.debug) !== '1') return
  globalThis.__vgTrace = globalThis.__vgTrace ?? []
  globalThis.__vgTrace.push(message)
  console.info(`[${LOG_TAG}] ${message}`)
}
