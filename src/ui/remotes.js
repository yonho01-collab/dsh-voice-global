/**
 * The two voice remotes, mounted from this package.
 *
 * The speech stack ships here, but the browser needs a client-side mount for
 * each remote: `remote.voiceSpeech` (recognise / synthesise) and
 * `remote.personalAgent` (the call channel). Until now those mounts only came
 * from `@deepseek-ai/dsh-client-ui-voice-conversation`, and the Host's client
 * module graph discovers that module from the row that names it — a subpath of
 * this package — so the client half never loaded and a call failed three
 * seconds in with nothing mounted.
 *
 * The remotes are mounted here instead, with the same generated typert remote
 * contributions that package imports. This is the remote half only: that
 * package's settings page and call button stay out, because this plugin owns
 * the one call surface and a second one collides on the composer slot.
 */
import voiceSpeech from '../../vendor/dsh-voice-speech-doubao/lib/typert.remote-client.js'
import personalAgent from '../../vendor/dsh-personal-agent/lib/typert.remote-client.js'

/** Remote contributions, in mount order. */
export const REMOTE_CONTRIBUTIONS = [
  { name: 'voiceSpeech', contribution: voiceSpeech },
  { name: 'personalAgent', contribution: personalAgent },
]

/**
 * Mount both remotes on a client context.
 *
 * Idempotent per context: mounting twice (another fiber, a retry) reuses the
 * first pair instead of registering a duplicate. The returned disposer
 * unmounts both, newest first, and clears the record so a later mount works.
 * @param {any} ctx - client plugin context.
 * @returns {Promise<() => Promise<void>>} disposer.
 */
export async function mountVoiceRemotes(ctx) {
  const state = (ctx.__vgRemoteMount ??= { mounts: [], done: null })
  if (state.done !== null) return state.done
  state.done = (async () => {
    try {
      for (const { contribution } of REMOTE_CONTRIBUTIONS) {
        state.mounts.push(await ctx.remote.$mount(contribution))
      }
    } catch (error) {
      // A half-mounted pair would leave one remote dangling: undo it first.
      await unmount(state)
      throw error
    }
    return () => unmount(state)
  })()
  return state.done
}

/**
 * Unmount what was mounted, newest first.
 * @param {{mounts: Array<() => Promise<void>|void>, done: any}} state - per-context record.
 * @returns {Promise<void>} resolves when every remote is gone.
 */
async function unmount(state) {
  const mounts = state.mounts.splice(0).reverse()
  state.done = null
  for (const release of mounts) {
    try {
      await release?.()
    } catch {
      // A remote that already went away must not block the rest.
    }
  }
}
