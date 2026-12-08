/**
 * Remote result envelope handling.
 *
 * `ctx.remote` methods answer either a bare value or `{ ok, value | error }`.
 * Every caller in this bundle wants the bare value, so one helper unwraps it.
 */
import { LOG_TAG } from './constants.js'

/**
 * Accept either a bare value or a Remote result envelope.
 * @param {unknown} value - service return value.
 * @returns {unknown} the unwrapped value.
 */
export function unwrap(value) {
  if (value && typeof value === 'object' && 'ok' in value) {
    if (!value.ok) throw new Error(`${LOG_TAG}: ${String(value.error?.code ?? 'remote failure')}`)
    return value.value
  }
  return value
}
