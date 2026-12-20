#!/usr/bin/env node
/**
 * Settings page, on real React: mount the plugin's `makeSettingsPage` with
 * ReactDOM.createRoot in a browser and click through it like a user — the three
 * tabs, an edited field, a save, a credential, a reopen.
 *
 * Why real React: the smoke test's hand-written hook stand-in could not carry
 * the page's own state (a tab click set state and nothing re-rendered), and
 * every hand-rolled fix reintroduced a render loop. React 19 is an exact
 * devDependency, bundled with esbuild into a temp file, so nothing here mimics
 * a renderer.
 *
 * Without Playwright or Chromium the suite prints `skip`; the gate counts a
 * skip as not-green.
 */
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const require = createRequire(import.meta.url)
const RELEASE = `v${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}`

/**
 * Find the Playwright install.
 * @returns {string | null} module path.
 */
function resolvePlaywright() {
  if (process.env.VG_PLAYWRIGHT) return process.env.VG_PLAYWRIGHT
  for (const candidate of ['playwright', 'playwright-core']) {
    try {
      return require.resolve(candidate)
    } catch { /* try the next one */ }
  }
  return null
}

/**
 * Find a Chromium binary for Playwright.
 * @param {{ executablePath?: () => string }} channel - Playwright's channel.
 * @returns {string | null} path, or null to let Playwright decide.
 */
function resolveChromium(channel) {
  if (process.env.VG_CHROME) return process.env.VG_CHROME
  try {
    const bundled = channel.executablePath()
    if (bundled && existsSync(bundled)) return bundled
  } catch { /* not installed */ }
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ].filter(Boolean)
  const relative = [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-linux/chrome',
    'chrome-linux64/chrome',
  ]
  for (const base of roots) {
    if (!existsSync(base)) continue
    let dirs = []
    try { dirs = readdirSync(base).filter(name => name.startsWith('chromium-')) } catch { continue }
    dirs.sort((a, b) => (Number(b.split('-').pop()) || 0) - (Number(a.split('-').pop()) || 0))
    for (const dir of dirs) {
      for (const rel of relative) {
        const candidate = join(base, dir, rel)
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return null
}

/** Leave the suite unrun when the tooling is absent, instead of reporting green. */
function skip(reason) {
  console.log(`skip ${reason}`)
  process.exit(0)
}

const PLAYWRIGHT = resolvePlaywright()
if (PLAYWRIGHT === null) skip('Playwright 未安装（npm install 或设置 VG_PLAYWRIGHT）')

let chromium
try {
  ({ chromium } = require(PLAYWRIGHT))
} catch (error) {
  skip(`Playwright 装上了但加载失败（${String(error?.message ?? error).split('\n')[0]}）`)
}

const CHROME = resolveChromium(chromium)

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

// Bundle real React + ReactDOM once, outside the page.
const bundleDir = mkdtempSync(join(tmpdir(), 'vg-react-'))
const bundlePath = join(bundleDir, 'react.mjs')
try {
  const { build } = require('esbuild')
  await build({
    absWorkingDir: root,
    entryPoints: [join(here, 'settings-real-react-bundle.mjs')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'esnext',
    outfile: bundlePath,
    logLevel: 'silent',
  })
} catch (error) {
  skip(`真实 React 打包失败（${String(error?.message ?? error).split('\n')[0]}）`)
}

let browser
try {
  const launchOptions = { headless: true }
  if (CHROME) launchOptions.executablePath = CHROME
  browser = await chromium.launch(launchOptions)
} catch (error) {
  skip(`Chromium 起不来（${String(error?.message ?? error).split('\n')[0]}）`)
}

const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 900, height: 1000 } })
const page = await context.newPage()
const pageErrors = []
page.on('pageerror', error => pageErrors.push(String(error?.message ?? error)))

await page.setContent('<!doctype html><html><body style="margin:0;background:#fff"><div id="root"></div></body></html>')
await page.addScriptTag({ content: readFileSync(bundlePath, 'utf8') })
await page.addScriptTag({ content: `
  window.__VG_TEST__ = true
  window.__vgCaptured = null
  window.__ModuleLoader__ = { load(spec) { window.__vgCaptured = spec } }
  try {
    const store = new Map()
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: key => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => { store.set(key, String(value)) },
        removeItem: key => { store.delete(key) },
      },
    })
  } catch { /* the real browser keeps its own */ }
` })
await page.addScriptTag({ content: readFileSync(join(root, 'client.js'), 'utf8') })

const measured = await page.evaluate(async () => {
  const React = window.__vgRealReact
  const spec = window.__vgCaptured
  const plugin = spec.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require(${name})`)
  })
  const { makeSettingsPage } = plugin.__test__
  const formValue = { asrProvider: 'deepseek', ttsProvider: 'deepseek' }
  // A fake voiceSpeech that answers the way the real remote does: catalog()
  // describes the providers, and the Host's credential store is probed through
  // remote.credentials. `describeCalls`/`setCalls` prove the page really talks
  // to it (the card otherwise sits on its "service not mounted" fallback).
  const credentialStore = new Map()
  const calls = { catalog: 0, describe: 0, set: [], mutate: 0, savedCount: 0, failNext: 0 }
  const speech = {
    catalog: async () => {
      calls.catalog += 1
      return {
        asrProvider: formValue.asrProvider,
        ttsProvider: formValue.ttsProvider,
        voice: { speaker: 'zh_female_xiaohe_uranus_bigtts' },
        voices: [{ speaker: 'zh_female_xiaohe_uranus_bigtts', name: '小何' }],
        settingsNamespace: 'dsh-voice-speech-doubao',
        credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN', deepseekApiKey: 'DEEPSEEK_API_KEY' },
      }
    },
    synthesize: async () => ({ ok: false, error: { code: 'not-configured', details: {} } }),
  }
  const remote = {
    namespaces: { voiceSpeech: { service: speech } },
    credentials: {
      describe: async refs => {
        calls.describe += 1
        return { ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: credentialStore.has(ref) }])) }
      },
      set: async (ref, value) => {
        // The Host's real set() resolves to nothing and throws on failure.
        calls.set.push(ref)
        if (calls.failNext > 0) {
          calls.failNext -= 1
          throw new Error('credential store refused the write')
        }
        credentialStore.set(ref, value)
      },
    },
  }
  // Faithful rc.4 ConfigForm shape: no update(), only the shared snapshot and
  // mutate/set/unset APIs. A mutate applies only the path ops it was handed.
  let formRevision = 3
  const countedForms = {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', value: { ...formValue }, revision: formRevision, writable: true }),
      subscribe: () => () => {},
      async mutate(...args) {
        const [ops] = args
        calls.mutate += 1
        calls.savedCount += 1
        for (const op of ops) {
          if (op.op !== 'set' || op.path.length !== 1) throw new Error('test form only accepts path-level set ops')
          formValue[op.path[0]] = op.value
        }
        formRevision += 1
        return true
      },
      set(field, value) { return this.mutate([{ op: 'set', path: [field], value }]) },
      unset(field) { return this.mutate([{ op: 'unset', path: [field] }]) },
    }),
  }
  const Page = makeSettingsPage({ remote, get: name => (name === 'configForms' ? countedForms : undefined) })
  const host = document.getElementById('root')
  const reactRoot = React.createRoot(host)
  reactRoot.render(React.createElement(Page, {}))
  const settle = () => new Promise(resolve => setTimeout(resolve, 60))
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const out = { calls }
  await settle()

  const tabs = () => [...host.querySelectorAll('.sp-tab')]
  const headerButton = () => host.querySelector('.sp-save .sp-btn')
  const statusOf = () => text(host.querySelector('.sp-status'))
  const stateOf = () => host.querySelector('.sp-status')?.dataset.state
  const setValue = (input, value) => {
    // React tracks the DOM value; the native setter makes the page's onChange
    // see a real edit, like a keystroke would.
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  out.tabs = tabs().map(node => text(node))
  out.status = statusOf()
  out.statusState = stateOf()
  out.headerPrimaryButtons = host.querySelector('.sp-save').querySelectorAll('.sp-btn.primary').length
  out.headerPrimaryInSave = host.querySelector('.sp-save .sp-btn.primary') !== null
  out.serviceCards = host.querySelectorAll('.sp-card').length
  out.serviceRows = host.querySelectorAll('.sp-row').length
  out.panelWidth = Math.round(host.querySelector('.sp').getBoundingClientRect().width)

  // 通用 tab, through the real button.
  tabs().find(node => text(node) === '通用')?.click()
  await settle()
  out.generalVisible = host.querySelector('.sp-body').textContent.includes('通话参数')
  out.generalHeading = text([...host.querySelectorAll('.vg-set-card-head')]
    .find(node => text(node).includes('通话参数')))
  out.generalCards = host.querySelectorAll('.vg-set-card').length
  out.generalRows = host.querySelectorAll('.vg-set-row').length
  const hotkey = [...host.querySelectorAll('input.vg-set-input')].find(input => input.getAttribute('placeholder') === 'Alt+V')
  out.hotkeyFound = Boolean(hotkey)
  if (hotkey) { setValue(hotkey, 'Alt+Shift+V'); await settle() }
  out.dirtyAfterEdit = statusOf()
  out.dirtyState = stateOf()
  out.saveEnabledAfterEdit = headerButton()?.disabled === false

  // The draft survives a tab round-trip.
  tabs().find(node => text(node) === '语音服务')?.click()
  await settle()
  out.serviceBack = text(host.querySelector('.sp-body')).includes('语音测试')
  tabs().find(node => text(node) === '通用')?.click()
  await settle()
  out.draftSurvivesTabs = [...host.querySelectorAll('input.vg-set-input')]
    .find(input => input.getAttribute('placeholder') === 'Alt+V')?.value ?? null

  // 高级 tab: the card's own rows sit in a details block; open it first, then
  // count what the user would see.
  tabs().find(node => text(node) === '高级')?.click()
  await settle()
  out.advancedVisible = text(host.querySelector('.sp-body')).includes('高级设置')
  const details = host.querySelector('details.vg-set-details')
  if (details && !details.open) { details.open = true; await settle() }
  out.advancedOpenedRowCount = host.querySelectorAll('.vg-set-row').length
  const speakSelect = host.querySelector('select.vg-set-select')
  out.speakOptions = speakSelect ? [...speakSelect.options].map(option => text(option)) : []

  // One save: the preference is written and the header stops saying dirty.
  // A second click while it runs must be ignored.
  headerButton()?.click()
  headerButton()?.click()
  await settle()
  await settle()
  out.savedHotkey = JSON.parse(window.localStorage.getItem('dsh.voice-global.settings') ?? '{}').hotkey ?? null
  out.statusAfterSave = statusOf()
  out.statusAfterSaveState = stateOf()

  // A typed key goes to the Host credential store on the same save, and the
  // provider change goes through the settings form.
  tabs().find(node => text(node) === '语音服务')?.click()
  await settle()
  const apiKey = host.querySelector('input[type="password"]')
  out.apiKeyPlaceholder = apiKey?.getAttribute('placeholder') ?? null
  if (apiKey) { setValue(apiKey, 'test-key-not-real'); await settle() }
  const doubao = [...host.querySelectorAll('.sp-seg button')].find(node => text(node) === '豆包')
  if (doubao) { doubao.click(); await settle() }
  headerButton()?.click()
  await settle()
  await settle()
  out.credentialStored = credentialStore.has('SPEECH_API_KEY')
  out.credentialCleared = host.querySelector('input[type="password"]')?.value === ''
  out.providerSaved = formValue.ttsProvider === 'doubao' || formValue.asrProvider === 'doubao'
  out.secondSaveIgnored = calls.savedCount === 1

  // Failure path: a refused write is reported per field and the key stays for
  // a retry; a second save (store healthy again) clears it.
  // Start from a clean form: the earlier successful save left a key typed in.
  credentialStore.delete('SPEECH_API_KEY')
  calls.failNext = 1
  tabs().find(node => text(node) === '语音服务')?.click()
  await settle()
  const retryField = () => host.querySelector('input[type="password"]')
  setValue(retryField(), '')
  await settle()
  setValue(retryField(), 'retry-key-not-real')
  await settle()
  headerButton()?.click()
  await settle()
  await settle()
  out.afterFailStatus = text(host.querySelector('.sp-status'))
  // The failure is readable on the card too; the header stays honest about
  // the unsaved field (the refused key is still in the draft).
  out.afterFailCardNote = text(host.querySelector('.sp-card'))
  out.afterFailState = host.querySelector('.sp-status')?.dataset.state
  out.afterFailNote = text(host.querySelector('.sp-note, .sp-hint, .sp-save')) || ''
  out.afterFailKeptValue = retryField()?.value ?? ''
  out.afterFailStored = credentialStore.has('SPEECH_API_KEY')
  headerButton()?.click()
  await settle()
  await settle()
  out.afterRetryStored = credentialStore.has('SPEECH_API_KEY')
  out.afterRetryCleared = retryField()?.value === ''
  out.afterRetryStatus = text(host.querySelector('.sp-status'))
  return out
  return out
})

check(measured.tabs.join('/') === '语音服务/通用/高级', 'the settings page keeps its three tabs', measured.tabs)
check(measured.panelWidth === 610, 'the settings panel keeps its 610 width', measured.panelWidth)
// The service is really attached: the card called catalog() and probed the
// credential store, so the page is showing live state, not the fallback.
check(measured.calls.catalog >= 1, 'the speech card asked the service for its catalogue', measured.calls.catalog)
check(measured.calls.describe >= 1, 'the speech card probed the Host credential store', measured.calls.describe)
check(measured.statusState === 'saved' && measured.status === '已保存',
  'with no credentials the header still reflects save state only', measured.status)
check(measured.headerPrimaryButtons === 1 && measured.headerPrimaryInSave === true,
  'the header carries the only save action', { total: measured.headerPrimaryButtons, inSave: measured.headerPrimaryInSave })
check(measured.serviceCards === 2, 'the 语音服务 tab renders both cards', measured.serviceCards)
check(measured.serviceRows >= 5, 'the 语音服务 card lists its rows', measured.serviceRows)
check(measured.generalVisible && measured.generalCards === 3 && measured.generalRows >= 10,
  'the 通用 tab renders its three cards through a real tab click', { cards: measured.generalCards, rows: measured.generalRows })
check(measured.generalHeading.startsWith(`通话参数 · ${RELEASE}`),
  'the call preferences heading carries the package release', measured.generalHeading)
check(measured.hotkeyFound === true, 'the 通用 tab shows the saved shortcut')
check(/未保存的改动 1 项/.test(measured.dirtyAfterEdit) && measured.dirtyState === 'dirty',
  'editing a field marks one unsaved change', measured.dirtyAfterEdit)
check(measured.saveEnabledAfterEdit === true, 'an unsaved change enables the save button')
check(measured.serviceBack === true, 'the 语音服务 tab comes back after a switch')
check(measured.draftSurvivesTabs === 'Alt+Shift+V', 'switching tabs keeps the unsaved draft', measured.draftSurvivesTabs)
// The advanced card has seven rows (session title, preset, three timing limits,
// spoken length, characters); all of them live inside its details block.
check(measured.advancedVisible && measured.advancedOpenedRowCount === 7,
  'the 高级 tab renders its rows once opened', measured.advancedOpenedRowCount)
check(measured.speakOptions[0] === '全部念完' && measured.speakOptions.length === 7,
  'the spoken-length setting reads in words, not "0 ="', measured.speakOptions)
// A second click while the first save is still running must not start it twice.
check(measured.secondSaveIgnored === true,
  'a second click during a save does not start another save', measured.calls.savedCount)
check(measured.savedHotkey === 'Alt+Shift+V', '保存 writes the preference', measured.savedHotkey)
check(measured.statusAfterSaveState !== 'dirty', 'after a save the header is no longer dirty', measured.statusAfterSave)
check(measured.apiKeyPlaceholder === '未填写', 'an unconfigured key asks to be filled', measured.apiKeyPlaceholder)
check(measured.credentialStored === true, '保存 writes a typed key to the Host store', measured.calls.set)
check(measured.credentialCleared === true, 'a stored key is not echoed back')
check(measured.providerSaved === true && measured.calls.mutate === 1,
  '保存 applies the provider change through the shared form mutate API', measured.calls)
// Failure path: a refused write is named per field, the key stays for a retry,
// nothing is reported as stored, and the retry after the store recovers clears
// the field and stores the key.
check(measured.afterFailStored === false,
  'a refused write does not land in the Host store', measured.afterFailStored)
check(!/已保存/.test(measured.afterFailStatus) && measured.afterFailState !== 'unverified',
  'a refused write is never reported as saved', { status: measured.afterFailStatus, state: measured.afterFailState })
check(measured.afterFailKeptValue === 'retry-key-not-real',
  'a refused key stays in the form for a retry (and is not echoed elsewhere)', measured.afterFailKeptValue)
check(measured.afterRetryStored === true, 'the retry writes the key once the store recovers')
check(measured.afterRetryCleared === true, 'a written key leaves the form')
check(pageErrors.length === 0, 'the page renders on real React without script errors', pageErrors)


// --- Pacing prompt (D-10): old 400/10 gets one non-blocking, refusable prompt.
const pacing = await page.evaluate(async () => {
  const React = window.__vgRealReact
  const plugin = window.__vgCaptured.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require(${name})`)
  })
  const { makeSettingsPage } = plugin.__test__
  const settle = () => new Promise(resolve => setTimeout(resolve, 60))
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  const stored = () => JSON.parse(window.localStorage.getItem('dsh.voice-global.settings') ?? '{}')
  const out = {}
  const mocks = () => {
    const formValue = { asrProvider: 'deepseek', ttsProvider: 'deepseek' }
    const forms = {
      get: () => ({
        getSnapshot: () => ({ status: 'ready', value: { ...formValue }, revision: 1, writable: true }),
        subscribe: () => () => {},
        async mutate(ops) {
          for (const op of ops) if (op.op === 'set' && op.path.length === 1) formValue[op.path[0]] = op.value
          return true
        },
        set(field, value) { return this.mutate([{ op: 'set', path: [field], value }]) },
        unset(field) { return this.mutate([{ op: 'unset', path: [field] }]) },
      }),
    }
    const speech = {
      catalog: async () => ({
        asrProvider: 'deepseek', ttsProvider: 'deepseek', voice: { speaker: 'sim' },
        voices: [], settingsNamespace: 'ns', credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN', deepseekApiKey: 'DEEPSEEK_API_KEY' },
      }),
    }
    return { remote: { namespaces: { voiceSpeech: { service: speech } }, credentials: { describe: async refs => ({ ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: false }])) }), set: async () => {} } }, get: name => (name === 'configForms' ? forms : undefined) }
  }
  let root = null
  let host = null
  const mountWith = async (raw) => {
    if (root) { root.unmount(); host.remove() }
    if (raw === null) window.localStorage.removeItem('dsh.voice-global.settings')
    else window.localStorage.setItem('dsh.voice-global.settings', JSON.stringify(raw))
    host = document.createElement('div')
    host.className = 'pacing-host'
    host.style.cssText = 'width:658px;padding:24px'
    document.body.appendChild(host)
    const Page = makeSettingsPage(mocks())
    root = React.createRoot(host)
    root.render(React.createElement(Page, {}))
    await settle()
  }
  const tabs = () => [...host.querySelectorAll('.sp-tab')]
  const clickTab = async name => { tabs().find(node => text(node) === name)?.click(); await settle() }
  const row = label => [...host.querySelectorAll('.vg-set-row')].find(node => node.textContent.includes(label))
  const prompt = () => host.querySelector('.sp-prompt')

  // 1. Fresh install: no prompt, new defaults, no extra setting row.
  await mountWith(null)
  out.freshPrompt = prompt() !== null
  await clickTab('通用')
  out.freshSilence = row('断句静音')?.querySelector('input')?.value ?? null
  out.freshSilenceRange = (() => { const input = row('断句静音')?.querySelector('input'); return input ? [input.min, input.max] : null })()
  await clickTab('高级')
  const advancedRow = row('第一句开口字符')
  out.freshFirstChunk = advancedRow?.querySelector('input')?.value ?? null
  out.freshHelp = text(advancedRow)
  out.rowsAdvanced = host.querySelectorAll('.vg-set-row').length

  // 2. Old defaults 400/10 with no choice: prompt shows, values untouched.
  await mountWith({ silenceMs: 400, firstChunkChars: 10 })
  out.oldPrompt = prompt() !== null
  out.oldPromptText = text(prompt())
  await clickTab('通用')
  out.oldSilence = row('断句静音')?.querySelector('input')?.value ?? null
  // An unrelated unsaved edit must survive the pacing choice.
  const hotkey = [...host.querySelectorAll('input.vg-set-input')].find(input => input.getAttribute('placeholder') === 'Alt+V')
  if (hotkey) { setValue(hotkey, 'Alt+Shift+V'); await settle() }
  out.oldDirty = text(host.querySelector('.sp-status'))
  out.oldStoredBefore = stored()
  ;[...host.querySelectorAll('.sp-prompt .sp-btn')].find(node => text(node) === '使用新节奏')?.click()
  await settle()
  out.acceptedStored = stored()
  out.acceptedPrompt = prompt() !== null
  out.acceptedDirty = text(host.querySelector('.sp-status'))
  out.acceptedSilenceInput = row('断句静音')?.querySelector('input')?.value ?? null

  // 3. Keep: only pacingChoice is written; the old values stay.
  await mountWith({ silenceMs: 400, firstChunkChars: 10 })
  out.keptPromptBefore = prompt() !== null
  ;[...host.querySelectorAll('.sp-prompt .sp-btn')].find(node => text(node) === '保留我的设置')?.click()
  await settle()
  out.keptStored = stored()
  out.keptPrompt = prompt() !== null
  await clickTab('通用')
  out.keptSilenceInput = row('断句静音')?.querySelector('input')?.value ?? null

  // 4. Manual edit + save while the prompt is open: choice recorded as manual.
  await mountWith({ silenceMs: 400, firstChunkChars: 10 })
  await clickTab('通用')
  const silenceInput = row('断句静音')?.querySelector('input')
  if (silenceInput) { setValue(silenceInput, '1200'); await settle() }
  host.querySelector('.sp-save .sp-btn')?.click()
  await settle()
  await settle()
  out.manualStored = stored()
  out.manualPrompt = prompt() !== null

  // 5. Custom values: never prompted, never changed.
  await mountWith({ silenceMs: 1500, firstChunkChars: 20, fillerDelayMs: 0, maxSpokenSentences: 3 })
  out.customPrompt = prompt() !== null
  out.customStored = stored()

  // 6. A kept user reopens: no prompt (not just hidden this session).
  await mountWith({ silenceMs: 400, firstChunkChars: 10, pacingChoice: 'kept' })
  out.reopenKeptPrompt = prompt() !== null
  return out
})

check(pacing.freshPrompt === false, 'AC-20: a fresh install sees no pacing prompt')
check(pacing.freshSilence === '900', 'AC-20: end-of-speech silence defaults to 900 ms', pacing.freshSilence)
check(pacing.freshSilenceRange?.join('/') === '300/4000', 'AC-23: the silence range is unchanged (300-4000)', pacing.freshSilenceRange)
check(pacing.freshFirstChunk === '0', 'AC-20: first-chunk characters defaults to 0', pacing.freshFirstChunk)
check(/等完整句（句号、问号、感叹号…）/.test(pacing.freshHelp) && !/等句号/.test(pacing.freshHelp),
  'AC-23: the first-chunk help reads the confirmed 0 = 等完整句（句号、问号、感叹号…）', pacing.freshHelp)
check(pacing.rowsAdvanced === 7, 'AC-20: no new setting row is added', pacing.rowsAdvanced)
check(pacing.oldPrompt === true && /新节奏可用：续说约 0\.9 秒 \+ 第一句完整再读/.test(pacing.oldPromptText)
  && /使用新节奏/.test(pacing.oldPromptText) && /保留我的设置/.test(pacing.oldPromptText),
'AC-22: old 400/10 shows the pacing prompt with both choices', pacing.oldPromptText)
check(pacing.oldSilence === '400', 'AC-22: old 400 is not changed silently', pacing.oldSilence)
check(pacing.acceptedPrompt === false, 'AC-22: accepting hides the prompt', pacing.acceptedPrompt)
check(pacing.acceptedStored.silenceMs === 900 && pacing.acceptedStored.firstChunkChars === 0
  && pacing.acceptedStored.pacingChoice === 'accepted',
'AC-22: accepting writes only 900/0 + accepted', pacing.acceptedStored)
check(pacing.acceptedStored.hotkey === 'Alt+V' && /未保存的改动 1 项/.test(pacing.acceptedDirty),
  'AC-22: accepting does not save other draft edits (hotkey keeps its stored value and stays dirty)',
  { stored: pacing.acceptedStored.hotkey, dirty: pacing.acceptedDirty })
check(pacing.acceptedSilenceInput === '900', 'AC-22: the silence input follows the accepted default', pacing.acceptedSilenceInput)
check(pacing.keptPromptBefore === true && pacing.keptPrompt === false, 'AC-22: keeping hides the prompt')
check(pacing.keptStored.silenceMs === 400 && pacing.keptStored.firstChunkChars === 10
  && pacing.keptStored.pacingChoice === 'kept',
'AC-22: keeping writes only the choice and keeps 400/10', pacing.keptStored)
check(pacing.keptSilenceInput === '400', 'AC-22: keeping leaves the old value in the form', pacing.keptSilenceInput)
check(pacing.manualStored.silenceMs === 1200 && pacing.manualStored.pacingChoice === 'manual'
  && pacing.manualPrompt === false,
'AC-22: a manual edit of the pacing values + save records manual and hides the prompt', pacing.manualStored)
check(pacing.customPrompt === false && pacing.customStored.silenceMs === 1500
  && pacing.customStored.firstChunkChars === 20 && pacing.customStored.fillerDelayMs === 0
  && pacing.customStored.maxSpokenSentences === 3,
'AC-21: custom values are never prompted or overwritten', pacing.customStored)
check(pacing.reopenKeptPrompt === false, 'AC-22: a kept choice stays gone after reopening')

// --- A prompt choice must not race an in-flight save, and a failed local
// write must be visible instead of pretending the choice was stored.
const pacingRace = await page.evaluate(async () => {
  const React = window.__vgRealReact
  const plugin = window.__vgCaptured.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require(${name})`)
  })
  const { makeSettingsPage } = plugin.__test__
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const text = node => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
  const KEY = 'dsh.voice-global.settings'
  const stored = () => JSON.parse(window.localStorage.getItem(KEY) ?? '{}')
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  const out = {}
  let root = null
  let host = null
  let releaseGate = null
  const mount = async ({ raw, slow = false }) => {
    if (root) { root.unmount(); host.remove() }
    root = null
    host = null
    releaseGate = null
    window.localStorage.setItem(KEY, JSON.stringify(raw))
    host = document.createElement('div')
    host.style.cssText = 'width:658px;padding:24px'
    document.body.appendChild(host)
    const gate = slow ? new Promise(resolve => { releaseGate = resolve }) : null
    const formValue = { asrProvider: 'deepseek', ttsProvider: 'deepseek' }
    const forms = {
      get: () => ({
        getSnapshot: () => ({ status: 'ready', value: { ...formValue }, revision: 1, writable: true }),
        subscribe: () => () => {},
        async mutate(ops) {
          for (const op of ops) if (op.op === 'set' && op.path.length === 1) formValue[op.path[0]] = op.value
          return true
        },
        set(field, value) { return this.mutate([{ op: 'set', path: [field], value }]) },
        unset(field) { return this.mutate([{ op: 'unset', path: [field] }]) },
      }),
    }
    const speech = {
      catalog: async () => ({
        asrProvider: 'deepseek', ttsProvider: 'deepseek', voice: { speaker: 'sim' },
        voices: [], settingsNamespace: 'ns',
        credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN', deepseekApiKey: 'DEEPSEEK_API_KEY' },
      }),
    }
    const remote = {
      namespaces: { voiceSpeech: { service: speech } },
      credentials: {
        describe: async refs => ({ ok: true, value: Object.fromEntries(refs.map(ref => [ref, { configured: false }])) }),
        // The credential write is the awaited Host step of 保存, held open by
        // the gate while the test tries to pick a pacing choice.
        set: async () => { if (gate) await gate },
      },
    }
    const Page = makeSettingsPage({ remote, get: name => (name === 'configForms' ? forms : undefined) })
    root = React.createRoot(host)
    root.render(React.createElement(Page, {}))
    await sleep(80)
  }
  const prompt = () => host.querySelector('.sp-prompt')
  const promptButtons = () => [...host.querySelectorAll('.sp-prompt .sp-btn')]
  const headerSave = () => host.querySelector('.sp-save .sp-btn')

  // 1. While the normal save awaits the Host, the prompt choice is disabled and
  //    a same-tick click before the re-render is blocked by the ref latch.
  await mount({ raw: { silenceMs: 400, firstChunkChars: 10 }, slow: true })
  const keyInput = host.querySelector('input[type="password"]')
  setValue(keyInput, 'not-a-real-key')
  await sleep(30)
  headerSave().click()
  promptButtons()[0].click()
  await sleep(40)
  out.duringDisabled = promptButtons().map(button => button.disabled)
  out.duringPrompt = prompt() !== null
  out.duringStored = stored()
  out.duringSaveLabel = text(headerSave())
  releaseGate?.()
  await sleep(160)
  out.afterPrompt = prompt() !== null
  out.afterStored = stored()
  out.afterDisabled = promptButtons().map(button => button.disabled)
  out.afterSaveLabel = text(headerSave())
  // Once the save is over the choice works normally again.
  promptButtons()[0].click()
  await sleep(80)
  out.afterChoice = stored()
  out.afterChoicePrompt = prompt() !== null

  // 2. A rejected local write: both the accept and the keep choice stay on
  //    screen, no value changes, and a visible error appears (no fake success).
  await mount({ raw: { silenceMs: 400, firstChunkChars: 10 } })
  const originalSet = window.localStorage.setItem.bind(window.localStorage)
  let broken = true
  window.localStorage.setItem = (...args) => {
    if (broken) throw new Error('quota exceeded')
    return originalSet(...args)
  }
  promptButtons()[0].click()
  await sleep(80)
  out.acceptFailedPrompt = prompt() !== null
  out.acceptFailedStored = stored()
  out.acceptFailedHint = text(host.querySelector('.sp-hint'))
  out.acceptFailedStatus = text(host.querySelector('.sp-status'))
  promptButtons()[1].click()
  await sleep(80)
  out.keepFailedPrompt = prompt() !== null
  out.keepFailedStored = stored()
  out.keepFailedHint = text(host.querySelector('.sp-hint'))

  // 3. The normal save path reports a local storage failure as a partial save,
  //    not as "已保存", and a retry after storage recovers does write.
  headerSave().click()
  await sleep(160)
  out.saveFailedStatus = text(host.querySelector('.sp-status'))
  out.saveFailedState = host.querySelector('.sp-status')?.dataset.state
  out.saveFailedHint = text(host.querySelector('.sp-hint'))
  out.saveFailedNote = text(host.querySelector('.sp-note'))
  out.saveFailedStored = stored()
  broken = false
  headerSave().click()
  await sleep(160)
  out.retryStored = stored()
  out.retryStatus = text(host.querySelector('.sp-status'))
  out.retryHint = text(host.querySelector('.sp-hint'))
  window.localStorage.setItem = originalSet
  if (root) root.unmount()
  host?.remove()
  return out
})

check(pacingRace.duringDisabled?.join(',') === 'true,true',
  'an in-flight save disables both pacing prompt choices', pacingRace.duringDisabled)
check(pacingRace.duringPrompt === true && pacingRace.duringStored.silenceMs === 400
  && pacingRace.duringStored.pacingChoice === undefined,
  'a click on a prompt choice during the save does not land in storage',
  pacingRace.duringStored)
check(/保存中/.test(pacingRace.duringSaveLabel), 'the save button reads 保存中 while the save awaits', pacingRace.duringSaveLabel)
check(pacingRace.afterPrompt === true && pacingRace.afterStored.silenceMs === 400
  && pacingRace.afterStored.pacingChoice === undefined,
  'the completed save did not overwrite the prompt with a stale draft', pacingRace.afterStored)
check(pacingRace.afterDisabled?.join(',') === 'false,false',
  'the prompt choices are usable again after the save settles', pacingRace.afterDisabled)
check(pacingRace.afterChoice.silenceMs === 900 && pacingRace.afterChoice.firstChunkChars === 0
  && pacingRace.afterChoice.pacingChoice === 'accepted' && pacingRace.afterChoicePrompt === false,
  'after the save the prompt choice still writes 900/0/accepted', pacingRace.afterChoice)
check(pacingRace.acceptFailedPrompt === true && pacingRace.acceptFailedStored.silenceMs === 400
  && pacingRace.acceptFailedStored.pacingChoice === undefined
  && /保存失败/.test(pacingRace.acceptFailedHint) && /本机设置/.test(pacingRace.acceptFailedHint),
  'a failed local write leaves the prompt open and shows the error', pacingRace.acceptFailedHint)
check(pacingRace.keepFailedPrompt === true && pacingRace.keepFailedStored.silenceMs === 400
  && pacingRace.keepFailedStored.pacingChoice === undefined
  && /保存失败/.test(pacingRace.keepFailedHint),
  'keeping also reports a failed local write and changes nothing', pacingRace.keepFailedHint)
check(pacingRace.saveFailedState === 'partial' && /本机设置未生效/.test(pacingRace.saveFailedStatus)
  && !/已保存 · 未验证/.test(pacingRace.saveFailedStatus) && pacingRace.saveFailedNote === '',
  'a failed preference write is reported as partial, never as saved',
  { status: pacingRace.saveFailedStatus, state: pacingRace.saveFailedState, note: pacingRace.saveFailedNote })
check(/保存失败/.test(pacingRace.saveFailedHint) && pacingRace.saveFailedStored.silenceMs === 400,
  'the failed save leaves the stored value untouched and shows the error', pacingRace.saveFailedHint)
check(pacingRace.retryStored.silenceMs === 400 && !/保存失败/.test(pacingRace.retryHint)
  && !/未生效/.test(pacingRace.retryStatus),
  'after storage recovers, retrying saves and clears the error',
  { status: pacingRace.retryStatus, hint: pacingRace.retryHint, stored: pacingRace.retryStored })

await browser.close()
if (failures > 0) {
  console.error(`\n${failures} settings page check(s) failed`)
  process.exit(1)
}
console.log('\nall settings page checks passed')
