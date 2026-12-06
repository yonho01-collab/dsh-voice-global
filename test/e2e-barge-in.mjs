/**
 * Interrupting the assistant must stop it and start a new turn.
 *
 * Speaks one real utterance, waits until the reply is playing, then pushes more
 * speech. Passes when the playback is cut (interrupted), the microphone takes
 * over, and a new answer still settles back to listening.
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.VG_PLAYWRIGHT || '/Users/yonhochen/.npm/_npx/31e32ef8478fbf80/node_modules/playwright')
const EXEC = process.env.VG_CHROME || '/Users/yonhochen/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
const browser = await chromium.launch({ executablePath: EXEC, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
const ctx = await browser.newContext()
const [n, v] = (process.env.VG_COOKIE || '').split('=')
if (n && v) await ctx.addCookies([{ name: n, value: v, domain: '127.0.0.1', path: '/', httpOnly: false, sameSite: 'Lax' }])
const page = await ctx.newPage()
await page.addInitScript(() => { localStorage.setItem('dsh.voice-global.debug', '1'); window.__vgPreset = 'voice-global' })
await page.goto(process.env.VG_URL, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(13000)
const out = await page.evaluate(async () => {
  const ch = window.__vgChannel
  const speech = ch.speech()
  const cat = await speech.catalog(new AbortController().signal)
  ch.catalog = cat && cat.ok !== undefined ? cat.value : cat
  ch.settings = { volume: 0, silenceMs: 600, threshold: 0.02, minSpeechMs: 120, maxUtteranceMs: 14000, maxChars: 600, fillerDelayMs: 0, maxSpokenSentences: 3, speaker: '', speechRate: 0, pitch: 0, style: 'natural', agentPreset: 'voice-global' }
  const tts = await speech.synthesize({ text: '给我讲讲你喜欢什么' }, new AbortController().signal)
  const handle = tts && tts.ok !== undefined ? tts.value : tts
  const words = []; let rate = 24000
  for await (const c of handle) { if (c.sampleRate) rate = c.sampleRate; const s = atob(c.audio); for (let i = 0; i < s.length; i += 2) { let x = (s.charCodeAt(i+1) << 8) | s.charCodeAt(i); if (x > 32767) x -= 65536; words.push(x / 32768) } }
  const outRate = 48000, ratio = outRate / rate
  const pcm = new Float32Array(Math.floor(words.length * ratio))
  for (let i = 0; i < pcm.length; i += 1) { const pos = i / ratio, i0 = Math.floor(pos), f = pos - i0; const a = words[i0] ?? 0, b = words[i0+1] ?? a; pcm[i] = a + (b - a) * f }
  let appends = 0
  ch.speaker = { volume: 0, context: new AudioContext(), cursor: 0, sources: new Set(),
    append() { appends += 1; this.sources.add(1); setTimeout(() => this.sources.delete(1), 120) },
    stop() { this.sources.clear() }, dispose() {}, get playing() { return this.sources.size > 0 } }
  const frame = 1024, step = Math.max(1, Math.round(1000 * frame / outRate))
  const feed = async data => { for (let i = 0; i < data.length; i += frame) { ch.onFrame(data.subarray(i, Math.min(i + frame, data.length)), outRate); await new Promise(r => setTimeout(r, step)) } }
  ch.update({ phase: 'listening', level: 0, error: null })
  await feed(pcm)
  await feed(new Float32Array(outRate))

  // Wait until the assistant is actually speaking, then cut in.
  let sawSpeaking = false
  for (let i = 0; i < 40; i += 1) {
    await new Promise(r => setTimeout(r, 250))
    const snap = ch.getSnapshot()
    if (snap.phase === 'speaking' || appends > 0) { sawSpeaking = true; break }
  }
  const beforeBarge = { appends, phase: ch.getSnapshot().phase }
  await feed(pcm.subarray(0, Math.min(pcm.length, outRate * 1)))
  const duringBarge = { recording: ch.getSnapshot().recording, interrupted: ch.interrupted === true, phase: ch.getSnapshot().phase }
  const appendsAtBarge = appends
  await feed(new Float32Array(outRate))
  let settled = false
  for (let i = 0; i < 40; i += 1) {
    await new Promise(r => setTimeout(r, 500))
    if (ch.getSnapshot().phase === 'listening' && appends > appendsAtBarge) { settled = true; break }
  }
  return { sawSpeaking, beforeBarge, duringBarge, appendsAtBarge, appendsEnd: appends, settled, phase: ch.getSnapshot().phase }
})
console.log(JSON.stringify(out, null, 1))
await browser.close()
