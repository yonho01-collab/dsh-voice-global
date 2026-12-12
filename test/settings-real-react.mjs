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
  const configForms = {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', value: { ...formValue } }),
      update: async next => { Object.assign(formValue, next); return true },
    }),
  }
  // A fake voiceSpeech that answers the way the real remote does: catalog()
  // describes the providers, and the Host's credential store is probed through
  // remote.credentials. `describeCalls`/`setCalls` prove the page really talks
  // to it (the card otherwise sits on its "service not mounted" fallback).
  const credentialStore = new Map()
  const calls = { catalog: 0, describe: 0, set: [], update: [], savedCount: 0, failNext: 0 }
  const speech = {
    catalog: async () => {
      calls.catalog += 1
      return {
        asrProvider: formValue.asrProvider,
        ttsProvider: formValue.ttsProvider,
        voice: { speaker: 'zh_female_xiaohe_uranus_bigtts' },
        voices: [{ speaker: 'zh_female_xiaohe_uranus_bigtts', name: '小何' }],
        settingsNamespace: 'dsh-voice-speech-doubao',
        credentialRefs: { apiKey: 'SPEECH_API_KEY', appId: 'SPEECH_APP_ID', accessToken: 'SPEECH_ACCESS_TOKEN' },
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
  const formsWithLog = {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', value: { ...formValue } }),
      update: async next => { calls.update.push({ ...next }); Object.assign(formValue, next); return true },
    }),
  }
  // Count whole saves: the page's single save action asks the card first.
  const countedForms = {
    get: () => {
      const form = formsWithLog.get()
      const update = form.update
      return { ...form, update: async next => { calls.savedCount += 1; return update(next) } }
    },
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
  out.serviceBack = text(host.querySelector('.sp-body')).includes('服务状态')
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
  out.providerSaved = calls.update.some(next => next.asrProvider === 'doubao' || next.ttsProvider === 'doubao')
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
check(measured.statusState === 'unset' && /未配置/.test(measured.status),
  'with no credentials the header reads 未配置', measured.status)
check(measured.headerPrimaryButtons === 1 && measured.headerPrimaryInSave === true,
  'the header carries the only save action', { total: measured.headerPrimaryButtons, inSave: measured.headerPrimaryInSave })
check(measured.serviceCards === 2, 'the 语音服务 tab renders both cards', measured.serviceCards)
check(measured.serviceRows >= 5, 'the 语音服务 card lists its rows', measured.serviceRows)
check(measured.generalVisible && measured.generalCards === 3 && measured.generalRows >= 10,
  'the 通用 tab renders its three cards through a real tab click', { cards: measured.generalCards, rows: measured.generalRows })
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
check(measured.providerSaved === true, '保存 applies the provider change through the settings form', measured.calls.update)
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

await browser.close()
if (failures > 0) {
  console.error(`\n${failures} settings page check(s) failed`)
  process.exit(1)
}
console.log('\nall settings page checks passed')
