/**
 * Node-side setup for the reusable v0.10.3 voice-preview browser harness.
 *
 * The harness loads the built client.js, real React 19 and the fixed PCM16
 * fixture. It has no network or profile access: speech, credentials, the call
 * observer and the AudioContext clock are in-page fakes; React and the built
 * client are real. Output is simulated, not captured or physically heard.
 */
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const require = createRequire(import.meta.url)

function resolvePlaywright() {
  if (process.env.VG_PLAYWRIGHT) return process.env.VG_PLAYWRIGHT
  for (const candidate of ['playwright', 'playwright-core']) {
    try {
      return require.resolve(candidate)
    } catch { /* try the next one */ }
  }
  return null
}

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

/** Whether the browser tooling needed by the harness is installed. */
export function browserTooling() {
  const playwright = resolvePlaywright()
  if (playwright === null) return { available: false, reason: 'Playwright 未安装（npm install 或设置 VG_PLAYWRIGHT）' }
  let chromium
  try {
    ({ chromium } = require(playwright))
  } catch (error) {
    return { available: false, reason: `Playwright 装上了但加载失败（${String(error?.message ?? error).split('\n')[0]}）` }
  }
  return { available: true, chromium, chrome: resolveChromium(chromium) }
}

/** Build the browser bundle exposing real React + ReactDOM.createRoot. */
export async function buildRealReactBundle() {
  const bundleDir = mkdtempSync(join(tmpdir(), 'vg-preview-react-'))
  const bundlePath = join(bundleDir, 'react.mjs')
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
  return { bundleDir, bundlePath }
}

/** Launch Chromium for the harness. Caller closes `browser`. */
export async function launchVoicePreviewBrowser() {
  const tooling = browserTooling()
  if (!tooling.available) throw new Error(tooling.reason)
  const bundle = await buildRealReactBundle()
  const launchOptions = {
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  }
  if (tooling.chrome) launchOptions.executablePath = tooling.chrome
  const browser = await tooling.chromium.launch(launchOptions)
  return { browser, ...bundle }
}

/**
 * Open one isolated page and install the in-page harness.
 * @param {import('playwright').Browser} browser - Playwright browser.
 * @param {string} bundlePath - React bundle produced above.
 * @param {{viewport?: {width:number,height:number}, deviceScaleFactor?: number}} [options] - context options.
 */
export async function openVoicePreviewPage(browser, bundlePath, options = {}) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: options.viewport ?? { width: 900, height: 1000 },
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error?.message ?? error)))
  await page.setContent('<!doctype html><html lang="zh-CN" data-dir="a" data-theme="light"><head></head><body style="margin:0;background:#fff"><div id="root"></div></body></html>')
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
  await page.addScriptTag({ content: readFileSync(bundlePath, 'utf8') })
  const fixture = JSON.parse(readFileSync(join(here, 'fixtures', 'voice-preview', 'blocks.json'), 'utf8'))
  await page.addScriptTag({ content: `window.__VG_PREVIEW_FIXTURE__ = ${JSON.stringify(fixture)}` })
  await page.addScriptTag({ content: readFileSync(join(here, 'voice-preview-harness-page.js'), 'utf8') })
  await page.addScriptTag({ content: readFileSync(join(root, 'client.js'), 'utf8') })
  const installed = await page.evaluate(() => window.__vgPreviewHarness.install())
  return { context, page, errors, installed }
}
