/**
 * Endpoint detector: the threshold decisions of one call, with no DOM, no
 * AudioContext and no channel state.
 *
 * `VoiceChannel.onFrame()` used to decide everything inline: learn the room,
 * compute onset/release/barge-in bars, accumulate silence and voiced time, and
 * pick the event. This module owns exactly those decisions so they can be
 * tested against synthetic rooms; the channel keeps only the side effects
 * (append frames, speculate, submit, cut playback).
 *
 * The limits are passed on every `push()` instead of being frozen in the
 * constructor: the speech catalog settles after the microphone opens, and the
 * channel reads `settings`/`catalog` per frame in the shipped 0.9.0 behaviour.
 * Passing them keeps that order exactly.
 */

/** Fixed ratios and windows of the 0.9.0 endpoint logic. */
const DEFAULTS = {
  /** How long after the microphone opens the room is measured, in ms. */
  calibrationMs: 250,
  /** Slow adaptation of the learned room level while nobody talks. */
  noiseAlpha: 0.02,
  /** Onset bar: `min(threshold*cap, max(threshold, floor*floorRatio))`. */
  onsetCapRatio: 6,
  onsetFloorRatio: 2.5,
  /** Release bar: lower than onset so a word tail still counts as speech. */
  releaseCapRatio: 0.8,
  releaseRatio: 0.6,
  releaseFloorRatio: 1.6,
  /** A barge-in must clear this multiple of the room-aware onset. */
  bargeInRatio: 2,
  /** Evidence needed to open a turn, in ms: normal / while our audio plays. */
  onsetMinMs: 60,
  bargeInMinMs: 240,
  /** Residual echo stays in the barge-in window this long after playback. */
  echoTailMs: 250,
}

/**
 * One call's endpoint state machine.
 * @param {object} [options] - overrides for the fixed ratios above.
 * @returns {object} the detector.
 */
export function createEndpointDetector(options = {}) {
  const config = { ...DEFAULTS, ...options }
  let noiseFloor = Infinity
  let silentMs = 0
  let voicedMs = 0
  let elapsedMs = 0

  /**
   * Level that starts a turn: above the room, above the configured
   * sensitivity, and capped so a loud room cannot make the call deaf.
   * @param {number} threshold - configured sensitivity.
   * @returns {number} onset threshold.
   */
  const onsetThreshold = threshold => {
    const floor = Number.isFinite(noiseFloor) ? noiseFloor : 0
    return Math.min(threshold * config.onsetCapRatio, Math.max(threshold, floor * config.onsetFloorRatio))
  }

  /**
   * Level that keeps a turn alive.
   * @param {number} threshold - configured sensitivity.
   * @param {number} onset - the onset threshold.
   * @returns {number} release threshold.
   */
  const releaseThreshold = (threshold, onset) => {
    const floor = Number.isFinite(noiseFloor) ? noiseFloor : 0
    return Math.min(onset * config.releaseCapRatio, Math.max(threshold * config.releaseRatio, floor * config.releaseFloorRatio))
  }

  /**
   * Learn the room level while nobody is talking.
   *
   * The first frames after the microphone opens are the only chance to measure
   * a room before a voice covers it, so they keep the minimum. Afterwards the
   * estimate follows the room slowly and drops at once when it gets quieter,
   * which keeps a fan from holding an utterance open forever. Residual echo of
   * our own playback never teaches the floor.
   * @param {object} frame - one analysis frame.
   * @param {number} frame.level - frame RMS.
   * @param {number} frame.threshold - configured sensitivity.
   * @param {number} frame.nowMs - wall clock for calibration.
   * @param {number} frame.calibrationEnd - calibration deadline.
   * @param {boolean} frame.playing - whether our own audio is playing.
   */
  const trackNoise = ({ level, threshold, nowMs, calibrationEnd, playing }) => {
    if (playing) return
    if (nowMs < calibrationEnd) {
      // A user who talks the instant the call opens must not teach the
      // detector that their voice is the noise floor.
      if (level < threshold * 4) noiseFloor = Math.min(noiseFloor, level)
      return
    }
    if (!Number.isFinite(noiseFloor)) {
      // No calibration window (a harness, or a stream that opened late):
      // only learn from a frame that already looks quiet.
      if (level <= threshold) noiseFloor = level
      return
    }
    // Only frames below the speech bar may raise the floor: learning from a
    // loud frame would let the first frame of a barge-in silence the rest.
    if (level < noiseFloor) { noiseFloor = level; return }
    if (level >= onsetThreshold(threshold)) return
    noiseFloor += (level - noiseFloor) * config.noiseAlpha
  }

  /**
   * Classify one frame.
   * @param {object} frame - analysis frame plus the call's current limits.
   * @param {number} frame.level - frame RMS.
   * @param {number} frame.frameMs - frame duration in ms.
   * @param {number} frame.nowMs - wall clock of the frame.
   * @param {boolean} frame.recording - whether a turn is already open.
   * @param {number} frame.threshold - configured sensitivity.
   * @param {number} frame.silenceMs - silence that closes a turn.
   * @param {number} frame.minSpeechMs - minimum voiced time to open a turn.
   * @param {number} frame.maxUtteranceMs - hard cap for one utterance.
   * @param {number} frame.calibrationEnd - calibration deadline.
   * @param {boolean} frame.playing - whether our own audio is playing.
   * @param {boolean} frame.speaking - whether the assistant is speaking.
   * @param {number} frame.playbackGuardUntil - echo guard deadline.
   * @param {number} frame.lastPlaybackAt - when audio was last scheduled.
   * @returns {{event: string, voiced: boolean, level: number, silentMs: number,
   *   voicedMs: number, elapsedMs: number, onset: number, release: number}} result.
   */
  const push = frame => {
    const {
      level, frameMs, nowMs, recording, threshold,
      silenceMs: silenceLimit, minSpeechMs, maxUtteranceMs,
      calibrationEnd, playing, speaking,
      playbackGuardUntil, lastPlaybackAt,
    } = frame
    if (!recording) trackNoise({ level, threshold, nowMs, calibrationEnd, playing })
    const onset = onsetThreshold(threshold)
    const release = releaseThreshold(threshold, onset)
    // Starting a turn has to clear the higher bar, but a turn already in
    // flight only has to clear the lower one: a quiet word tail is speech.
    const voiced = recording ? level > release : level > onset

    if (recording) {
      elapsedMs += frameMs
      if (voiced) silentMs = 0
      else silentMs += frameMs
      let event = 'none'
      if (elapsedMs >= maxUtteranceMs) event = 'max-length'
      else if (silentMs >= silenceLimit) event = 'endpoint'
      return { event, voiced, level, silentMs, voicedMs, elapsedMs, onset, release }
    }

    // Not recording: watch for the onset of speech, which also barges in.
    // The first frames after the microphone opens measure the room; a turn
    // must not start on that measurement.
    if (nowMs < calibrationEnd) {
      return { event: 'none', voiced, level, silentMs, voicedMs, elapsedMs, onset, release }
    }
    const echoWindow = playing || nowMs - lastPlaybackAt < config.echoTailMs
    const bargeBar = echoWindow ? onset * config.bargeInRatio : onset
    if (level > bargeBar) voicedMs += frameMs
    else voicedMs = 0
    // Right after playback starts the echo canceller has not converged yet;
    // counting that tail as speech would barge in on our own voice.
    if (nowMs < playbackGuardUntil) voicedMs = 0
    // A barge-in needs more evidence than a normal onset: it cuts a sentence.
    const needed = echoWindow ? Math.max(minSpeechMs, config.bargeInMinMs) : Math.max(minSpeechMs, config.onsetMinMs)
    if (voicedMs < needed) {
      return { event: 'none', voiced, level, silentMs, voicedMs, elapsedMs, onset, release }
    }
    return {
      event: playing || speaking ? 'barge-in' : 'onset',
      voiced,
      level,
      silentMs,
      voicedMs,
      elapsedMs,
      onset,
      release,
    }
  }

  return {
    /** @returns {number} learned room level. */
    get noiseFloor() { return noiseFloor },
    /** @returns {number} silence accumulated in the open turn. */
    get silentMs() { return silentMs },
    /** @returns {number} voiced time accumulated while waiting for onset. */
    get voicedMs() { return voicedMs },
    /** @returns {number} length of the open turn. */
    get elapsedMs() { return elapsedMs },
    onsetThreshold,
    releaseThreshold,
    /** Forget the room and every counter, for a fresh call. */
    reset() {
      noiseFloor = Infinity
      silentMs = 0
      voicedMs = 0
      elapsedMs = 0
    },
    /** Zero the per-utterance counters, keeping the learned room. */
    resetUtterance() {
      silentMs = 0
      voicedMs = 0
      elapsedMs = 0
    },
    push,
  }
}
