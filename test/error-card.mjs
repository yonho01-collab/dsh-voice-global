/**
 * Error card rendering test: which controls and advice the card shows is
 * decided by the *current* error only. A microphone failure may offer the
 * microphone path; any other failure (speech service, ASR/TTS, session) must
 * not — including right after a microphone failure, where an earlier version
 * leaked the hidden state into the next error.
 *
 * Runs the built client.js in a throwaway HOME so nothing touches a profile.
 * `node test/error-card.mjs`; exits 1 on failure.
 */
import { mkdtempSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
process.env.HOME = mkdtempSync(join(tmpdir(), 'voice-global-card-'))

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

// ------------------------------------------------------------------ DOM stub

/**
 * A minimal element that behaves like the DOM pieces the card touches.
 * @param {string} tag - tag name.
 * @param {string} className - class list.
 * @param {string} [text] - initial text.
 * @returns {object} element stub.
 */
function element(tag, className, text = '') {
  const node = {
    tagName: tag.toUpperCase(),
    className,
    textContent: text,
    hidden: false,
    disabled: false,
    dataset: {},
    children: [],
    listeners: {},
    style: {},
    append(...items) { node.children.push(...items) },
    appendChild(item) { node.children.push(item); return item },
    addEventListener(type, handler) { (node.listeners[type] ??= []).push(handler) },
    setAttribute() {},
  }
  return node
}

globalThis.document = {
  createElement: tag => element(tag, '', ''),
  documentElement: { dataset: {}, className: '' },
  querySelector: () => null,
  querySelectorAll: () => [],
}

const captured = {}
globalThis.window = { __ModuleLoader__: { load(spec) { captured.spec = spec } } }
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.__VG_TEST__ = true

new Function(readFileSync(join(here, '..', 'client.js'), 'utf8'))()

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useRef: value => ({ current: value }),
  useCallback: fn => fn,
  useMemo: fn => fn(),
}
const plugin = captured.spec.factory(name => {
  if (name === 'react') return React
  throw new Error(`unexpected require(${name})`)
})
const { createErrorCard } = plugin.__test__ ?? {}
check(typeof createErrorCard === 'function', 'the module exposes the error card factory', Object.keys(plugin.__test__ ?? {}).slice(0, 8))

/**
 * Render one snapshot and report what the card shows.
 * @param {object} card - card from the factory.
 * @param {object} snapshot - state.
 * @returns {object} visible parts.
 */
function renderState(card, snapshot) {
  card.render(snapshot)
  const node = card.node
  const nodes = []
  const collect = item => {
    if (!item) return
    nodes.push(item)
    for (const child of item.children ?? []) collect(child)
  }
  collect(node)
  const find = className => nodes.find(item => String(item.className ?? '').split(' ').includes(className)) ?? null
  return {
    hidden: node.hidden === true,
    head: find('vg-error-head')?.textContent ?? '',

    text: find('vg-error-text')?.textContent ?? '',
    // The microphone settings button is the plain one in the actions row.
    settingsHidden: nodes.find(item => item.className === 'vg-error-btn')?.hidden ?? null,
    hintHidden: find('vg-error-hint')?.hidden ?? null,
  }
}

if (typeof createErrorCard === 'function') {
  const card = createErrorCard({ channel: { getSnapshot: () => ({ phase: 'error' }) } })

  const mic = renderState(card, {
    phase: 'error',
    error: { code: 'microphone', stage: 'microphone', details: {}, message: '麦克风失败 · 没有权限' },
  })
  check(mic.hidden === false, 'a microphone error shows the card')
  check(mic.settingsHidden === false && mic.hintHidden === false,
    'a microphone error offers the microphone path', { settings: mic.settingsHidden, hint: mic.hintHidden })

  // Now a service failure straight after the microphone one: nothing from the
  // previous error may leak, and there is no microphone advice.
  const speech = renderState(card, {
    phase: 'error',
    error: { code: 'provider-failed', stage: 'speech', details: { at: 'catalog' }, message: '语音服务失败 · 服务返回异常' },
  })
  check(speech.hidden === false && speech.text === '语音服务失败 · 服务返回异常',
    'a service failure shows its own text', speech.text)
  check(speech.settingsHidden === true && speech.hintHidden === true,
    'a service failure hides the microphone button and its advice', { settings: speech.settingsHidden, hint: speech.hintHidden, })

  const unmounted = renderState(card, {
    phase: 'error',
    error: { code: 'speech-not-mounted', stage: 'speech', details: { mounted: '0 个' }, message: '语音服务失败 · 服务返回异常' },
  })
  check(unmounted.settingsHidden === true && unmounted.hintHidden === true,
    'an unmounted service shows no microphone advice either', { settings: unmounted.settingsHidden, hint: unmounted.hintHidden })

  const asr = renderState(card, {
    phase: 'error',
    error: { code: 'missing-credentials', stage: 'asr', details: {}, message: '识别失败 · 未配置语音凭据' },
  })
  check(asr.settingsHidden === true && asr.hintHidden === true,
    'a recognition failure shows no microphone advice', { settings: asr.settingsHidden, hint: asr.hintHidden })

  const cleared = renderState(card, { phase: 'listening' })
  check(cleared.hidden === true, 'leaving the error state hides the card')
}

// ------------------------------------------------- describeFailure → 卡片文案
// The real mapping runs here, not a hand-written failure object: each code
// gets its own words, and none of them may leak the internal inventory or a
// raw exception.
if (typeof createErrorCard === 'function') {
  const { describeFailure } = plugin.__test__ ?? {}
  check(typeof describeFailure === 'function', 'the module exposes describeFailure', Object.keys(plugin.__test__ ?? {}).slice(0, 10))
  if (typeof describeFailure === 'function') {
    const card = createErrorCard({ channel: { getSnapshot: () => ({ phase: 'error' }) } })
    const show = failure => renderState(card, { phase: 'error', error: failure })

    const unmounted = show(describeFailure('speech', Object.assign(
      new Error('internal: namespaces 4 个，语音相关 无'),
      { code: 'speech-not-mounted', details: { stage: 'speech', waitedMs: 3000 } },
    )))
    check(/语音服务失败 · 语音服务没连上/.test(unmounted.text) && unmounted.text !== '语音服务失败 · 服务返回异常',
      'an unmounted service says it never connected', unmounted.text)
    check(!/namespaces|个|internal/.test(unmounted.text), 'the unmounted text carries no internal inventory', unmounted.text)

    const catalog = show(describeFailure('speech', Object.assign(
      new Error('RemoteError: protocol'),
      { code: 'provider-failed', details: { at: 'catalog', reason: 'protocol' } },
    )))
    check(/读不到语音配置/.test(catalog.text), 'a catalogue failure says the configuration could not be read', catalog.text)

    const provider = show(describeFailure('tts', Object.assign(
      new Error('raw provider stack'),
      { code: 'provider-failed', details: { reason: 'network' } },
    )))
    check(/合成失败 · 网络失败/.test(provider.text), 'a concrete provider failure keeps its own reason', provider.text)
    check(!/raw provider stack/.test(provider.text), 'no raw exception text reaches the card', provider.text)

    const legacy = show({ message: '麦克风失败 · 没有权限' })
    check(legacy.text === '麦克风失败 · 没有权限', 'an older failure without a reason keeps its stored message', legacy.text)

    const unknown = show({ code: 'provider-failed', details: {}, reason: '服务返回异常' })
    check(unknown.settingsHidden === true && unknown.hintHidden === true,
      'even the unknown default shows no microphone advice', { settings: unknown.settingsHidden, hint: unknown.hintHidden })
  }
}

if (failures > 0) {
  console.error(`\n${failures} error card check(s) failed`)
  process.exit(1)
}
console.log('\nall error card checks passed')
