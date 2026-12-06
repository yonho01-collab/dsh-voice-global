/**
 * One continuous end-to-end call turn, no human needed.
 *
 * Real speech audio from the mounted speech service is upsampled to the capture
 * rate and pushed through `channel.onFrame`, followed by silence. That exercises
 * endpointing, recognition, the voice session, the reply, synthesis and the
 * playback queue in a single run.
 *
 * Usage:
 *   VG_URL=http://127.0.0.1:<port>/ VG_COOKIE='<auth cookie>' node test/e2e-turn.mjs
 * The cookie is the `dsh-auth-*` value for that port; the channel is exposed by
 * setting `dsh.voice-global.debug=1` (the script does that for you).
 */
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
// Playwright is a dev-only dependency of this checkout, not of the plugin, so it
// is resolved from wherever the CLI that launched this script installed it.
const PLAYWRIGHT = process.env.VG_PLAYWRIGHT
  || '/Users/yonhochen/.npm/_npx/31e32ef8478fbf80/node_modules/playwright'
const { chromium } = require(PLAYWRIGHT)
// The bundled browser behind this Playwright build may not match the one that is
// installed; point VG_CHROME at a Chrome for Testing binary when it is missing.
const EXEC = process.env.VG_CHROME
  || '/Users/yonhochen/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
const browser = await chromium.launch({ executablePath: EXEC, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
const ctx = await browser.newContext()
const [name, value] = (process.env.VG_COOKIE || '').split('=')
if (name && value) await ctx.addCookies([{ name, value, domain: '127.0.0.1', path: '/', httpOnly: false, sameSite: 'Lax' }])
const page = await ctx.newPage()
const CONFIG = { preset: process.env.VG_PRESET || '', turns: Number(process.env.VG_TURNS) || 1 }
await page.addInitScript(cfg => {
  // The channel is only exposed on demand; the preset and turn count ride along
  // so one navigate sets up the whole run.
  window.__vgPreset = cfg.preset
  window.__vgTurns = cfg.turns
  localStorage.setItem('dsh.voice-global.debug', '1')
  localStorage.removeItem('dsh.voice-global.session')
  localStorage.removeItem('dsh.voice-global.session-preset')
}, CONFIG)
await page.goto(process.env.VG_URL, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(13000)

const result = await page.evaluate(async () => {
  const ch = window.__vgChannel
  if (!ch) return { noChannel: true }
  const speech = ch.speech()
  if (!speech) return { noSpeech: true }
  const out = { phases: [], appends: 0 }
  // Pass VG_PRESET to exercise a specific Agent preset (for example voice-global).
  const preset = window.__vgPreset || ''

  const cat = await speech.catalog(new AbortController().signal)
  ch.catalog = cat && cat.ok !== undefined ? cat.value : cat
  ch.settings = { volume: 0, silenceMs: 600, threshold: 0.02, minSpeechMs: 120, maxUtteranceMs: 14000,
    maxChars: 600, fillerDelayMs: 0, maxSpokenSentences: 3, speaker: '', speechRate: 0, pitch: 0, style: 'natural',
    agentPreset: preset }

  // Real speech from the TTS service.
  const tts = await speech.synthesize({ text: '你好，你能听到我说话吗' }, new AbortController().signal)
  const handle = tts && tts.ok !== undefined ? tts.value : tts
  const words = []
  let rate = 24000
  for await (const c of handle) {
    if (c.sampleRate) rate = c.sampleRate
    const s = atob(c.audio)
    for (let i = 0; i < s.length; i += 2) {
      const lo = s.charCodeAt(i), hi = s.charCodeAt(i + 1)
      let v = (hi << 8) | lo
      if (v > 32767) v -= 65536
      words.push(v / 32768)
    }
  }
  out.speechSeconds = Number((words.length / rate).toFixed(2))

  // Upsample the 24 kHz speech to the 48 kHz capture rate.
  const outRate = 48000
  const ratio = outRate / rate
  const pcm48 = new Float32Array(Math.floor(words.length * ratio))
  for (let i = 0; i < pcm48.length; i += 1) {
    const pos = i / ratio
    const i0 = Math.floor(pos)
    const frac = pos - i0
    const a = words[i0] ?? 0
    const b = words[i0 + 1] ?? a
    pcm48[i] = a + (b - a) * frac
  }

  const speakerCtx = new AudioContext()
  ch.speaker = {
    volume: 0, context: speakerCtx, cursor: 0, sources: new Set(),
    append() { out.appends += 1; this.sources.add(1); setTimeout(() => this.sources.delete(1), 400) },
    stop() { this.sources.clear() },
    dispose() {},
    get playing() { return this.sources.size > 0 },
  }

  ch.recording = false; ch.utterance = []; ch.preroll = []; ch.silentMs = 0; ch.voicedMs = 0; ch.elapsedMs = 0
  ch.update({ phase: 'listening', level: 0, error: null })
  const frame = 1024
  const step = Math.max(1, Math.round(1000 * frame / outRate))
  const feed = async data => {
    for (let i = 0; i < data.length; i += frame) {
      ch.onFrame(data.subarray(i, Math.min(i + frame, data.length)), outRate)
      await new Promise(r => setTimeout(r, step))
    }
  }
  const turns = []
  const wanted = Math.max(1, Number(window.__vgTurns) || 1)
  for (let turn = 1; turn <= wanted; turn += 1) {
    const before = out.appends
    await feed(pcm48)
    if (turn === 1) out.afterSpeech = ch.getSnapshot().recording
    await feed(new Float32Array(outRate * 1.5))
    if (turn === 1) out.afterSilence = ch.getSnapshot().recording
    let settled = false
    for (let i = 0; i < 40; i += 1) {
      await new Promise(r => setTimeout(r, 500))
      const snap = ch.getSnapshot()
      if (!out.phases.includes(snap.phase)) out.phases.push(snap.phase)
      out.user = snap.userText || out.user
      out.reply = (snap.assistantText || '').slice(0, 100)
      out.error = snap.error || out.error
      if (snap.phase === 'listening' && out.appends > before) { settled = true; break }
    }
    turns.push({ turn, heard: ch.getSnapshot().userText, said: (ch.getSnapshot().assistantText || '').slice(0, 80), audio: out.appends - before, settled })
    if (!settled) break
    await new Promise(r => setTimeout(r, 800))
  }
  out.turns = turns
  out.finalPhase = ch.getSnapshot().phase
  out.duration = ch.getSnapshot().duration
  return out
})
console.log(JSON.stringify(result, null, 1))
await browser.close()
