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
const packageInfo = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
const lockInfo = JSON.parse(readFileSync(join(here, '..', 'package-lock.json'), 'utf8'))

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
assert(packageInfo.version === '0.10.3', 'package.json carries the 0.10.3 release version')
assert(lockInfo.version === packageInfo.version && lockInfo.packages?.['']?.version === packageInfo.version,
  'package-lock root versions match package.json')
assert(new RegExp(`vgRelease\\s*=\\s*"v${packageInfo.version.replace(/\./g, '\\.')}"`).test(source),
  'client.js carries the release label generated from package.json')

/** Minimal React stand-in: components only create elements here. */
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useCallback: callback => callback,
}

const plugin = captured.spec.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})

assert(Array.isArray(plugin.inject) && plugin.inject.includes('slots'), 'declares its injected services')
assert(plugin.inject.includes('remote.credentials'), 'declares the credential remote the service page writes through')

/** Recorded slot registrations from `apply`. */
const registered = []
/** Slot keys the module asked to inject into. */
const injected = []
/** Minimal client context exposing the services the module declares. */
const context = {
  sessions: {},
  remote: {},
  effect(factory, _label) { const dispose = factory(); return typeof dispose === 'function' ? dispose : () => {} },
  // Nested plugin contexts: a registration made inside one is disposed with it,
  // which is how the composer entry survives (or loses) a single-slot race.
  plugin(child) { child.apply?.({ slots: this.slots, effect: this.effect }); return () => {} },
  slots: {
    inject(name, callback) { injected.push(name); callback() },
    register(spec, component) { registered.push({ ...spec, component }); return () => {} },
  },
}
await plugin.apply(context)

// A second context where another plugin already owns the single-value composer
// slot: the conflict must cost only the phone button, never the whole plugin.
const conflictRegistered = []
const conflicting = {
  sessions: {},
  remote: {},
  effect(factory, _label) { const dispose = factory(); return typeof dispose === 'function' ? dispose : () => {} },
  plugin(child) {
    try { child.apply?.({ slots: conflicting.slots, effect: conflicting.effect }) } catch { /* conflict contained */ }
    return () => {}
  },
  slots: {
    calls: 0,
    inject(name, callback) { callback() },
    register(spec, component) {
      if (spec.name === 'conversation.input.activity') {
        conflicting.slots.calls += 1
        throw new Error('single slot "conversation.input.activity" already has a registration at priority 0')
      }
      conflictRegistered.push({ ...spec, component })
      return () => {}
    },
  },
}
let conflictThrew = false
try { await plugin.apply(conflicting) } catch { conflictThrew = true }
assert(!conflictThrew, 'a composer-slot conflict does not reject the plugin mount')
assert(conflictRegistered.some(entry => entry.name === 'sidebar.session.action'), 'the sidebar entry survives a composer-slot conflict')

assert(injected.includes('settings.section'), 'contributes to settings.section')
assert(injected.includes('sidebar.session.action'), 'contributes the sidebar entry')
assert(!injected.includes('shell.overlay'), 'the call dock no longer rides the overlay slot')
assert(registered.length === 3, 'registers the settings section, the sidebar entry and the composer entry')
const composer = registered.find(entry => entry.name === 'conversation.input.activity')
assert(composer !== undefined, 'contributes the composer phone button')
// A leftover duplicate mount used to pass ctx without the channel and crash
// the whole client apply in a real browser (the harness has no DOM).
assert(!/attachDock\(ctx\)(?!,)/.test(source), 'mounts the call window with the shared channel exactly once')
// The floating window belongs to the global 语音频道 channel; conversation
// calls get their own channels and never their own dock.
assert((source.match(/attachDock\(ctx, globalChannel/g) ?? []).length === 1,
  'exactly one call-window mount per apply, bound to the global channel')
for (const entry of registered) {
  let tree
  try { tree = entry.component() } catch (error) { console.error('THREW', entry.name, String(error)) }
  assert(tree !== undefined && tree !== null, `renders ${entry.name}`)
}

const settingsSections = registered.filter(entry => entry.name === 'settings.section')
assert(settingsSections.length === 1, 'registers exactly one settings page for the plugin')
assert(settingsSections[0]?.label?.() === 'dsh-voice-global', 'the settings page is labelled dsh-voice-global')

const sidebar = registered.find(entry => entry.name === 'sidebar.session.action')
let sidebarTree
try {
  sidebarTree = sidebar.component({ children: React.createElement('span', null, 'new session'), wide: true })
} catch (error) {
  console.error('THREW sidebar', String(error))
}
assert(sidebarTree !== undefined && sidebarTree !== null, 'renders the sidebar entry with the host content')

// The composer entry is the retired voice-call button's replacement: idle it is
// a plain start button and must not claim the composer (the host would hide the
// transcript and the toolbar); only a dialling call takes the composer over.
const reported = []
let idleTree
try {
  idleTree = composer.component({ locked: false, onActiveChange: value => reported.push(value) })
} catch (error) {
  console.error('THREW composer', String(error))
}
assert(idleTree !== undefined && idleTree !== null, 'renders the composer entry')
const composerButton = idleTree?.children?.find?.(child => child?.props?.['data-testid'] === 'voice-global-composer-entry')
assert(composerButton !== undefined, 'the composer entry is addressable by test id')
assert(composerButton?.props?.disabled === false, 'the composer entry is enabled while the composer is not locked')
assert(reported.every(value => value === false), 'an idle call never takes the composer over')
assert(/makeComposerEntry/.test(source), 'the composer entry builder is present')
assert(/composerEntry: true/.test(source), 'the composer button is on by default')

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

  // Eager first piece: speech starts on a clause instead of the full stop.
  const eager = splitSentences('我这边先确认一下，然后告诉你结果', false, 600, 8)
  assert(eager.sentences[0]?.replace(/[，,]$/, '') === '我这边先确认一下', 'cuts the first piece at a clause')
  assert(eager.rest === '然后告诉你结果', 'keeps the text after the clause')
  const clauseLess = splitSentences('长'.repeat(40), false, 600, 14)
  assert(clauseLess.sentences[0]?.length === 28, 'a clause-less opening stops at twice the target')
  const eagerOff = splitSentences('我这边先确认一下，然后告诉你结果', false, 600, 0)
  assert(eagerOff.sentences.length === 0, 'zero keeps the full-stop behaviour')
  const mixed = splitSentences('我这边先确认一下，然后告诉你结果。接着再说别的。', false, 600, 8)
  assert(mixed.sentences[1] === '然后告诉你结果。', 'later pieces still wait for a full stop')
}

// Speakable sentence cleanup: eager clause cuts leave a trailing separator that
// must not reach synthesis.
const sentenceSource = source.match(/function speakableSentence[\s\S]*?\n    }\n/)?.[0]
assert(typeof sentenceSource === 'string', 'speakable sentence cleanup is present')
if (sentenceSource) {
  const speakableOf = new Function(`function speakable(text) {${
    source.match(/function speakable\(text\) \{[\s\S]*?\n    }\n/)?.[0]
      .replace('function speakable(text) {', '').replace(/\n    }\n$/, '')
  }}; ${sentenceSource}; return speakableSentence`)()
  assert(speakableOf('好的，') === '好的', 'drops a trailing comma from an eager cut')
  assert(speakableOf('先确认一下：') === '先确认一下', 'drops a trailing colon from an eager cut')
  assert(speakableOf('完整一句。') === '完整一句。', 'keeps sentence punctuation')
  assert(speakableOf('**重点**，') === '重点', 'cleans markdown before dropping the separator')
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

// Speakable cleanup: emoji, markdown and list markers must not be read aloud.
const speakableSource = source.match(/function speakable[\s\S]*?\n    }\n/)?.[0]
assert(typeof speakableSource === 'string', 'speakable cleanup is present')
if (speakableSource) {
  const speakable = new Function(`${speakableSource}; return speakable`)()
  assert(speakable('Hello! 👋') === 'Hello! ', 'drops emoji')
  assert(speakable('**重点**内容') === '重点内容', 'drops emphasis markers')
  assert(speakable('- 第一项\n- 第二项') === '第一项，第二项', 'drops list markers')
  assert(speakable('看 [文档](https://example.com) 吧') === '看 文档 吧', 'keeps link text')
  assert(speakable('用 `code` 说明') === '用 code 说明', 'unwraps inline code')
}

// Entry identity: the same entry folded twice must not be folded again.
const entryKeySource = source.match(/function entryKey[\s\S]*?\n    }\n/)?.[0]
assert(typeof entryKeySource === 'string', 'entry identity helper is present')
if (entryKeySource) {
  const entryKey = new Function(`${entryKeySource}; return entryKey`)()
  const durable = { type: 'event', event: { type: 'assistant/message', seq: 12 } }
  const transient = { type: 'transient', event: { seq: 11, time: 1, data: { attemptId: 'a1', step: 0, chunk: { type: 'text-delta', text: 'x' } } } }
  assert(entryKey(durable) !== entryKey(transient), 'durable and transient entries differ')
  assert(entryKey(durable) === entryKey({ ...durable }), 'same durable entry keeps one identity')
  assert(entryKey(transient) === entryKey({ ...transient, event: { ...transient.event } }), 'same transient entry keeps one identity')
}

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
