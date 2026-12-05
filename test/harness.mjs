/**
 * Static harness for the Client module: loads client.js inside a stubbed
 * browser shell, drives `apply` through recorded slot registrations, renders
 * both contributions, and exercises the settings and sentence-splitting logic.
 *
 * Run with `node test/harness.mjs`.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'client.js'), 'utf8')

/** Collected module registration. */
const captured = {}
globalThis.window = { __ModuleLoader__: { load(spec) { captured.spec = spec } } }
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
globalThis.localStorage = {
  store: new Map(),
  getItem(key) { return this.store.has(key) ? this.store.get(key) : null },
  setItem(key, value) { this.store.set(key, String(value)) },
}

new Function(source)()

let failures = 0
/**
 * Report one assertion.
 * @param {boolean} condition - whether it held.
 * @param {string} label - description.
 */
function assert(condition, label) {
  if (condition) console.log('ok  ', label)
  else { console.error('FAIL', label); failures += 1 }
}

assert(captured.spec?.id === 'dsh-voice-global', 'registers factory under the package name')

/** Minimal React stand-in: components only create elements here. */
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
}

const plugin = captured.spec.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})

assert(Array.isArray(plugin.inject) && plugin.inject.includes('slots'), 'declares its injected services')

/** Recorded slot registrations from `apply`. */
const registered = []
/** Slot keys the module asked to inject into. */
const injected = []
/** Minimal client context with both inject styles the module uses. */
const context = {
  sessions: {},
  remote: {},
  slots: {
    inject(name, callback) { injected.push(name); callback() },
    register(spec, component) { registered.push({ ...spec, component }); return () => {} },
  },
  /** Activates a plugin once its service dependencies resolve. */
  inject(services, apply) {
    for (const service of services) injected.push(service)
    return apply(context)
  },
}
await plugin.apply(context, async () => { throw new Error('not installed in the harness') })

assert(injected.includes('shell.overlay'), 'contributes to shell.overlay')
assert(injected.includes('settings.section'), 'contributes to settings.section')
assert(registered.length === 2, 'registers exactly two slots')
for (const entry of registered) {
  let tree
  try { tree = entry.component() } catch (error) { console.error('THREW', entry.name, String(error)) }
  assert(tree !== undefined && tree !== null, `renders ${entry.name}`)
}

const settings = registered.find(entry => entry.name === 'settings.section')
assert(typeof settings?.label === 'function' && settings.label().length > 0, 'settings section has a label')

// Split helpers are internal; exercise them through a tiny re-open of the
// module scope by evaluating the helper bodies with the same source.
const splitSource = source.match(/function splitSentences[\s\S]*?\n    }\n/)?.[0]
assert(typeof splitSource === 'string', 'sentence splitter is present')
if (splitSource) {
  const splitSentences = new Function(`${splitSource}; return splitSentences`)()
  const streamed = splitSentences('你好。今天天气不错。后面还有', false, 600)
  assert(streamed.sentences.length === 2, 'splits finished sentences and keeps the remainder')
  assert(streamed.rest === '后面还有', 'keeps trailing unterminated text')
  const flushed = splitSentences(streamed.rest, true, 600)
  assert(flushed.sentences[0] === '后面还有', 'flush emits the trailing text')
  const long = splitSentences('长'.repeat(700), false, 600)
  assert(long.sentences[0].length === 600, 'caps an unterminated sentence at maxChars')
}

// Hotkey matching.
const hotkeySource = source.match(/function matchesHotkey[\s\S]*?\n    }\n/)?.[0]
assert(typeof hotkeySource === 'string', 'hotkey matcher is present')
if (hotkeySource) {
  const matchesHotkey = new Function(`${hotkeySource}; return matchesHotkey`)()
  const event = { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, key: 'v' }
  assert(matchesHotkey(event, 'Alt+V'), 'matches Alt+V')
  assert(!matchesHotkey({ ...event, metaKey: true }, 'Alt+V'), 'rejects extra modifiers')
  assert(!matchesHotkey({ ...event, key: 'b' }, 'Alt+V'), 'rejects a different key')
}

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
