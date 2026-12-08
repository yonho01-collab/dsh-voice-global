/**
 * Endpoint detector checks: the threshold decisions extracted from
 * `VoiceChannel.onFrame()`, driven with synthetic rooms.
 *
 * Run with `node test/endpoint.mjs`. Pure module: no DOM, no AudioContext.
 *
 * The numbers here are the expectations for the 0.9.0 thresholds; per
 * REWORK-PLAN §6, changing the detector must change this file first.
 */
import { createEndpointDetector } from '../src/audio/endpoint.js'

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

const FRAME_MS = 20
/** Current call limits as `onFrame()` computes them. */
const limits = {
  threshold: 0.012,
  silenceMs: 400,
  minSpeechMs: 200,
  maxUtteranceMs: 13500,
  calibrationEnd: 0,
  playing: false,
  speaking: false,
  playbackGuardUntil: 0,
  lastPlaybackAt: -1e9,
}

/**
 * Push one frame with the shared limits.
 * @param {object} detector - detector under test.
 * @param {object} frame - fields to override.
 * @returns {object} the detector result.
 */
const push = (detector, frame) => detector.push({
  frameMs: FRAME_MS,
  ...limits,
  ...frame,
})

// ---------------------------------------------------------- quiet room
{
  const detector = createEndpointDetector()
  // Calibration: quiet room, below threshold, no turn starts.
  let now = 0
  let result
  for (let i = 0; i < 15; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.001, nowMs: now, calibrationEnd: 300 })
  }
  check(result.event === 'none', 'a quiet room during calibration never opens a turn', result)
  check(detector.noiseFloor === 0.001, 'calibration learns the room floor', detector.noiseFloor)

  // Speech: above the onset bar, long enough to count.
  let onsetAt = null
  for (let i = 0; i < 20; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.3, nowMs: now, calibrationEnd: 300 })
    if (result.event === 'onset') { onsetAt = i; break }
  }
  check(onsetAt !== null, 'speech in a quiet room opens a turn', result)
  check(detector.voicedMs >= 200 && detector.voicedMs < 240,
    'onset needs the minSpeechMs evidence (200 ms default)', detector.voicedMs)

  // Keep talking: no endpoint while voiced.
  for (let i = 0; i < 10; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.3, recording: true, nowMs: now, calibrationEnd: 300 })
  }
  check(result.event === 'none' && detector.silentMs === 0,
    'voiced frames keep the turn open', { event: result.event, silent: detector.silentMs })

  // Silence: the endpoint closes the turn only after silenceMs.
  let endpointAt = null
  for (let i = 0; i < 40; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.0, recording: true, nowMs: now, calibrationEnd: 300 })
    if (result.event === 'endpoint') { endpointAt = i; break }
  }
  check(endpointAt !== null, 'silence reaches the endpoint', result)
  check(detector.silentMs >= 400 && detector.silentMs < 440,
    'endpoint waits for silenceMs', detector.silentMs)

  // A quiet word tail above the release bar is still speech.
  const tail = createEndpointDetector()
  let t = 0
  for (let i = 0; i < 30; i += 1) { t += FRAME_MS; push(tail, { level: 0.001, nowMs: t, calibrationEnd: 0 }) }
  for (let i = 0; i < 10; i += 1) { t += FRAME_MS; push(tail, { level: 0.3, recording: true, nowMs: t, calibrationEnd: 0 }) }
  const before = tail.silentMs
  t += FRAME_MS
  const tailResult = push(tail, { level: 0.02, recording: true, nowMs: t, calibrationEnd: 0 })
  check(tailResult.voiced === true && tail.silentMs === before,
    'a level between release and onset still counts as speech', { voiced: tailResult.voiced, silent: tail.silentMs })
}

// ---------------------------------------------------------- noisy room
{
  const detector = createEndpointDetector()
  let now = 0
  // Calibration in a noisy room: the floor is learned, not treated as speech.
  for (let i = 0; i < 20; i += 1) {
    now += FRAME_MS
    push(detector, { level: 0.03, nowMs: now, calibrationEnd: 400 })
  }
  check(detector.noiseFloor === 0.03, 'a noisy room is learned as the floor', detector.noiseFloor)
  let result
  for (let i = 0; i < 50; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.03, nowMs: now, calibrationEnd: 400 })
  }
  check(result.event === 'none', 'steady room noise above the configured threshold never opens a turn', result)
  // Speech must still clear the room-aware bar.
  let onset = false
  for (let i = 0; i < 10; i += 1) {
    now += FRAME_MS
    if (push(detector, { level: 0.4, nowMs: now, calibrationEnd: 400 }).event === 'onset') onset = true
  }
  check(onset, 'speech above the room-aware bar still opens a turn')
}

// ---------------------------------------------------------- echo / barge-in
{
  const detector = createEndpointDetector()
  let now = 0
  for (let i = 0; i < 10; i += 1) { now += FRAME_MS; push(detector, { level: 0.001, nowMs: now, calibrationEnd: 0 }) }
  // Residual echo: above onset but below the 2x barge-in bar.
  let result
  for (let i = 0; i < 30; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.02, nowMs: now, calibrationEnd: 0, playing: true })
  }
  check(result.event === 'none', 'residual echo below the barge-in bar never interrupts', result)

  // Real voice: above 2x onset, but under 240 ms it is not enough evidence.
  let bargeAt = null
  for (let i = 0; i < 30; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.4, nowMs: now, calibrationEnd: 0, playing: true })
    if (result.event === 'barge-in') { bargeAt = i; break }
  }
  check(bargeAt === 11, 'a barge-in needs max(minSpeechMs, 240 ms) of evidence while playing', bargeAt)

  // The post-playback echo tail keeps the barge-in bar without `playing`.
  const afterPlayback = createEndpointDetector()
  let t = 0
  for (let i = 0; i < 10; i += 1) { t += FRAME_MS; push(afterPlayback, { level: 0.001, nowMs: t, calibrationEnd: 0 }) }
  let tailResult
  for (let i = 0; i < 11; i += 1) {
    t += FRAME_MS
    tailResult = push(afterPlayback, { level: 0.4, nowMs: t, calibrationEnd: 0, lastPlaybackAt: t - 200 })
  }
  check(tailResult.event === 'none', 'the echo tail keeps the barge-in evidence bar after playback stops', tailResult)
  t += FRAME_MS
  tailResult = push(afterPlayback, { level: 0.4, nowMs: t, calibrationEnd: 0, lastPlaybackAt: t - 200 })
  check(tailResult.event === 'onset', 'with playback already stopped the same evidence opens a turn', tailResult)
  // While the assistant is still speaking, the same evidence must cut it.
  t += FRAME_MS
  tailResult = push(afterPlayback, { level: 0.4, nowMs: t, calibrationEnd: 0, lastPlaybackAt: t - 200, speaking: true })
  check(tailResult.event === 'barge-in', 'speaking without playback still barges in on the same evidence', tailResult)
}

// ---------------------------------------------------------- max length
{
  const detector = createEndpointDetector()
  let now = 0
  let result
  for (let i = 0; i < 10; i += 1) { now += FRAME_MS; push(detector, { level: 0.001, nowMs: now, calibrationEnd: 0 }) }
  for (let i = 0; i < 5; i += 1) { now += FRAME_MS; push(detector, { level: 0.3, nowMs: now, calibrationEnd: 0 }) }
  for (let i = 0; i < 800; i += 1) {
    now += FRAME_MS
    result = push(detector, { level: 0.3, recording: true, nowMs: now, calibrationEnd: 0, maxUtteranceMs: 700 })
    if (result.event !== 'none') break
  }
  check(result.event === 'max-length', 'an overlong utterance ends at maxUtteranceMs', result.event)
  check(detector.elapsedMs >= 700 && detector.elapsedMs < 740,
    'max-length fires at the limit, not later', detector.elapsedMs)
}

// ---------------------------------------------------------- reset
{
  const detector = createEndpointDetector()
  let now = 0
  for (let i = 0; i < 10; i += 1) { now += FRAME_MS; push(detector, { level: 0.001, nowMs: now, calibrationEnd: 0 }) }
  push(detector, { level: 0.3, nowMs: now + FRAME_MS, calibrationEnd: 0 })
  check(Number.isFinite(detector.noiseFloor), 'the detector learned a floor before reset')
  detector.reset()
  check(detector.noiseFloor === Infinity && detector.voicedMs === 0 && detector.elapsedMs === 0,
    'reset forgets the room and the counters')
}

console.log(failures === 0 ? '\nall endpoint checks passed' : `\n${failures} endpoint check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
