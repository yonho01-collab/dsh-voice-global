/**
 * Remote result envelope handling.
 *
 * `ctx.remote` methods answer either a bare value or `{ ok, value | error }`.
 * Every caller in this bundle wants the bare value, so one helper unwraps it.
 */
import { unwrapRemote } from './errors.js'

/**
 * Accept either a bare value or a Remote result envelope.
 * @param {unknown} value - service return value.
 * @returns {unknown} the unwrapped value.
 */
export function unwrap(value) {
  return unwrapRemote(value)
}

/** Speech namespace handed over by the optional inject stage; null until it lands. */
export const speechHolder = { service: null }

/** Personal-agent namespace; opening its call stream marks the Session live. */
export const personalHolder = { service: null }

/**
 * Look a remote namespace up directly on the connection.
 *
 * The declared-inject path can stay pending when the owning client mounts
 * late, which left the dock saying "no speech plugin" on a healthy Host.
 * @param {any} ctx - client plugin context.
 * @param {string} name - namespace name, e.g. voiceSpeech.
 * @returns {any} the service, or null.
 */
export function remoteService(ctx, name) {
  try {
    const namespaces = ctx?.remote?.namespaces
    if (!namespaces) return null
    const entry = namespaces instanceof Map ? namespaces.get(name) : namespaces[name]
    return entry?.service ?? null
  } catch {
    return null
  }
}
