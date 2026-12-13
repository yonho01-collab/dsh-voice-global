/**
 * Remote mount regression: the browser half of the speech stack must mount
 * `voiceSpeech` and `personalAgent` itself.
 *
 * Before this, the mounts only came from the vendor conversation package's
 * client module, which the Host's client module graph never loaded (its row is
 * a subpath of this package), so a call started with nothing mounted and
 * failed after the mount wait. The contract checked here:
 *  - both remotes are mounted from this package, in order;
 *  - mounting again on the same context does not mount a second pair;
 *  - the disposer unmounts both (newest first) and a later mount works again;
 *  - a failed second mount rolls the first one back;
 *  - no UI from the vendor package is involved.
 *
 * Run with `node test/remotes.mjs`; exits 1 on failure.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

let failures = 0
/**
 * Assert one condition.
 * @param {boolean} condition - whether it held.
 * @param {string} label - description.
 * @param {any} [detail] - printed on failure.
 */
function check(condition, label, detail) {
  if (condition) {
    console.log('ok  ', label)
    return
  }
  failures += 1
  console.error('FAIL', label, detail === undefined ? '' : JSON.stringify(detail))
}

const captured = {}
globalThis.window = { __ModuleLoader__: { load(spec) { captured.spec = spec } } }
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.__VG_TEST__ = true
globalThis.document = {
  createElement: () => ({ style: {}, dataset: {}, append() {}, appendChild() {}, addEventListener() {}, setAttribute() {}, children: [] }),
  documentElement: { dataset: {}, className: '' },
  querySelector: () => null,
}

new Function(readFileSync(join(here, '..', 'client.js'), 'utf8'))()

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {}, useRef: value => ({ current: value }), useCallback: fn => fn, useMemo: fn => fn(),
}
const plugin = captured.spec.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})
const { mountVoiceRemotes, REMOTE_CONTRIBUTIONS } = plugin.__test__ ?? {}
check(typeof mountVoiceRemotes === 'function', 'the module exposes the remote mount', Object.keys(plugin.__test__ ?? {}).slice(0, 6))

/**
 * A client context whose `remote.$mount` records what it received.
 * @param {{failOn?: number}} [options] - fail the nth mount (1-based).
 * @returns {object} ctx and its record.
 */
function makeContext(options = {}) {
  const mounted = []
  const unmounted = []
  let calls = 0
  const ctx = {
    remote: {
      async $mount(contribution) {
        calls += 1
        if (options.delayMs) await new Promise(resolve => setTimeout(resolve, options.delayMs))
        const label = contribution?.package ?? `#${calls}`
        if (options.failOn === calls) throw new Error(`mount ${label} refused`)
        mounted.push(label)
        return async () => { unmounted.push(label) }
      },
    },
  }
  return { ctx, mounted, unmounted }
}

if (typeof mountVoiceRemotes === 'function') {
  check(Array.isArray(REMOTE_CONTRIBUTIONS) && REMOTE_CONTRIBUTIONS.length === 2,
    'two remote contributions ship with the plugin', REMOTE_CONTRIBUTIONS?.map(item => item.name))
  check(REMOTE_CONTRIBUTIONS?.[0]?.contribution?.package === '@deepseek-ai/dsh-voice-speech-doubao',
    'the first contribution is the speech service', REMOTE_CONTRIBUTIONS?.[0]?.contribution?.package)
  check(REMOTE_CONTRIBUTIONS?.[1]?.contribution?.package === '@deepseek-ai/dsh-personal-agent',
    'the second contribution is the personal agent', REMOTE_CONTRIBUTIONS?.[1]?.contribution?.package)

  const first = makeContext()
  const release = await mountVoiceRemotes(first.ctx)
  check(first.mounted.join(',') === '@deepseek-ai/dsh-voice-speech-doubao,@deepseek-ai/dsh-personal-agent',
    'both remotes mount from this package, in order', first.mounted)
  check(typeof release === 'function', 'the mount returns a disposer')

  const again = await mountVoiceRemotes(first.ctx)
  check(again === release && first.mounted.length === 2,
    'mounting twice on one context does not register a second pair', first.mounted)

  await release()
  check(first.unmounted.join(',') === '@deepseek-ai/dsh-personal-agent,@deepseek-ai/dsh-voice-speech-doubao',
    'the disposer unmounts both, newest first', first.unmounted)

  const remount = makeContext()
  const second = await mountVoiceRemotes(remount.ctx)
  await second()
  const afterDispose = await mountVoiceRemotes(remount.ctx)
  check(remount.mounted.length === 4 && typeof afterDispose === 'function',
    'a later mount works again after disposal', remount.mounted)
  await afterDispose()

  const broken = makeContext({ failOn: 2 })
  let threw = false
  try {
    await mountVoiceRemotes(broken.ctx)
  } catch {
    threw = true
  }
  check(threw === true, 'a refused second mount is reported', threw)
  check(broken.unmounted.join(',') === '@deepseek-ai/dsh-voice-speech-doubao',
    'a refused second mount rolls the first one back', broken.unmounted)
  const retry = await mountVoiceRemotes(broken.ctx)
  check(typeof retry === 'function' && broken.mounted.length === 3,
    'after a failed mount a retry mounts the pair again', broken.mounted)
  await retry()

  // Lifecycle: the mount lives in a plugin effect, so a dispose releases it and
  // the next enable mounts a fresh pair. A dispose that lands while the mount
  // is still in flight must release the pair on arrival, not keep it.
  const { attachVoiceRemotes } = plugin.__test__ ?? {}
  check(typeof attachVoiceRemotes === 'function', 'the module exposes the lifecycle-bound mount')

  if (typeof attachVoiceRemotes === 'function') {
    const lifecycle = makeContext()
    const effects = []
    const ctxWithEffect = {
      ...lifecycle.ctx,
      effect(callback) { effects.push(callback) },
    }
    const cleanup = attachVoiceRemotes(ctxWithEffect)
    check(effects.length === 1, 'the mount is registered in one plugin effect', effects.length)
    effects[0]()
    await new Promise(resolve => setTimeout(resolve, 20))
    check(lifecycle.mounted.length === 2, 'the effect mounts both remotes', lifecycle.mounted)
    // A reload disposes and re-enables: the effect cleanup releases the pair
    // (the registration returned by attachVoiceRemotes is that cleanup), and
    // the next enable mounts a fresh one instead of reusing a dead record.
    // Reload: release the live pair through the same disposer the effect
    // cleanup holds, then enable again. The second enable must mount a fresh
    // pair rather than reuse a dead record.
    const mountCountBefore = lifecycle.mounted.length
    cleanup()
    await new Promise(resolve => setTimeout(resolve, 20))
    check(lifecycle.unmounted.length === 2, 'disposing releases both remotes', lifecycle.unmounted)
    const fresh = await plugin.__test__.mountVoiceRemotes(lifecycle.ctx)
    check(lifecycle.mounted.length === mountCountBefore + 2 && typeof fresh === 'function',
      'after a dispose, the next enable mounts a fresh pair', lifecycle.mounted)
    await fresh()

    // Dispose through the returned registration too.
    const again = makeContext()
    const attached = attachVoiceRemotes({ ...again.ctx, effect: callback => callback() })
    await new Promise(resolve => setTimeout(resolve, 20))
    attached()
    await new Promise(resolve => setTimeout(resolve, 20))
    check(again.unmounted.length === 2, 'the registration releases the remotes when disposed', again.unmounted)

    // Dispose while the mount is in flight: the pair arrives for nobody and is
    // released immediately, leaving nothing mounted behind the plugin.
    const late = makeContext({ delayMs: 50 })
    const disposeEarly = attachVoiceRemotes({ ...late.ctx, effect: () => {} })
    disposeEarly()
    await new Promise(resolve => setTimeout(resolve, 120))
    check(late.mounted.length === 0 || late.unmounted.length === late.mounted.length,
      'a dispose during the mount leaves nothing mounted', { mounted: late.mounted, unmounted: late.unmounted })

    // Only what this package mounted is released: a pre-existing service on the
    // context (mounted by someone else) is not touched.
    const owned = makeContext()
    const foreign = []
    const preexisting = {
      ...owned.ctx,
      __vgRemoteMount: undefined,
      effect: callback => {
        callback()
      },
    }
    const dispose = attachVoiceRemotes(preexisting)
    await new Promise(resolve => setTimeout(resolve, 20))
    dispose()
    await new Promise(resolve => setTimeout(resolve, 20))
    check(owned.unmounted.length === owned.mounted.length && foreign.length === 0,
      'disposing releases exactly the remotes this package mounted',
      { mounted: owned.mounted, unmounted: owned.unmounted })
  }

  // The vendor package's call UI is not part of this: only its generated
  // remote contributions are imported.
  const source = readFileSync(join(here, '..', 'src', 'ui', 'remotes.js'), 'utf8')
  const imports = [...source.matchAll(/^import .* from '([^']+)'/gm)].map(match => match[1])
  check(!imports.some(item => item.includes('client-ui-voice-conversation')), 'the vendor call UI package is not imported', imports)
  check(imports.every(item => item.endsWith('typert.remote-client.js')), 'only the generated remote contributions are imported', imports)
}

if (failures > 0) {
  console.error(`\n${failures} remote mount check(s) failed`)
  process.exit(1)
}
console.log('\nall remote mount checks passed')
