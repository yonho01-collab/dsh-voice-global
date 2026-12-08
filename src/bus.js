/**
 * Tiny typed event bus over the four window events of C6.
 *
 * The three UI roots (dock, composer entry, settings page) live in separate
 * React trees and only share `window`; naming the events in one place and
 * wrapping dispatch/listen is what keeps "someone forgot a listener" from
 * failing silently. Event names and dispatch semantics stay exactly the old
 * `new Event(name)` / `window.addEventListener`, so behaviour is unchanged.
 */
import { BUS_EVENTS } from './shared/constants.js'

/** Event names, re-exported for call sites that only need the constant. */
export const BUS = BUS_EVENTS

/**
 * Create a bus bound to one event target.
 * @param {EventTarget} [target] - defaults to `window`.
 * @returns {{ emit: (name: string, payload?: unknown) => void,
 *   on: (name: string, listener: EventListener) => () => void,
 *   off: (name: string, listener: EventListener) => void }} the bus.
 */
export function createBus(target = globalThis.window) {
  return {
    /**
     * Dispatch one event. No payload keeps the old plain `Event`, which is
     * what every current listener expects.
     * @param {string} name - event name from C6.
     * @param {unknown} [payload] - optional detail for future listeners.
     */
    emit(name, payload) {
      if (payload === undefined) {
        target.dispatchEvent(new Event(name))
        return
      }
      target.dispatchEvent(new CustomEvent(name, { detail: payload }))
    },
    /**
     * Listen for one event.
     * @param {string} name - event name from C6.
     * @param {EventListener} listener - handler.
     * @returns {() => void} unsubscribe.
     */
    on(name, listener) {
      target.addEventListener(name, listener)
      return () => target.removeEventListener(name, listener)
    },
    /**
     * Remove one listener.
     * @param {string} name - event name from C6.
     * @param {EventListener} listener - handler.
     */
    off(name, listener) {
      target.removeEventListener(name, listener)
    },
  }
}

/** The page-wide bus shared by the dock, the composer and the settings page. */
export const appBus = createBus()
