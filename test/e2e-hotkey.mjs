/**
 * The global shortcut must start a call, and unrelated keys must not.
 *
 * Uses an injected openMicrophone that throws, so nothing touches the real
 * microphone while still proving the shortcut reached channel.start().
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.VG_PLAYWRIGHT || '/Users/yonhochen/.npm/_npx/31e32ef8478fbf80/node_modules/playwright')
const EXEC = process.env.VG_CHROME || '/Users/yonhochen/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
const browser = await chromium.launch({ executablePath: EXEC, headless: true })
const ctx = await browser.newContext()
const [n, v] = (process.env.VG_COOKIE || '').split('=')
if (n && v) await ctx.addCookies([{ name: n, value: v, domain: '127.0.0.1', path: '/', httpOnly: false, sameSite: 'Lax' }])
const page = await ctx.newPage()
await page.addInitScript(() => localStorage.setItem('dsh.voice-global.debug', '1'))
await page.goto(process.env.VG_URL, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(13000)
const out = await page.evaluate(async () => {
  const ch = window.__vgChannel
  if (!ch) return { noCh: true }
  // Stop before touching the microphone: we only care whether the shortcut fires.
  ch.openMicrophone = async () => { throw new Error('hotkey reached start') }
  const idleBefore = document.querySelector('[data-testid=voice-global-idle]') !== null
  const dispatch = (opts) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...opts }))
  dispatch({ key: 'x', code: 'KeyX', altKey: true })
  await new Promise(r => setTimeout(r, 600))
  const afterUnrelated = ch.getSnapshot().phase
  dispatch({ key: 'v', code: 'KeyV', altKey: true })
  await new Promise(r => setTimeout(r, 1500))
  const afterHotkey = ch.getSnapshot().phase
  const errorText = ch.getSnapshot().error
  return { idleBefore, afterUnrelated, afterHotkey, errorText: String(errorText || '').slice(0, 60) }
})
console.log(JSON.stringify(out, null, 1))
await browser.close()
