/**
 * Synthesis queue: turn speakable sentences into ordered playback.
 *
 * The functions take the live `VoiceChannel` as their first argument instead of
 * being methods, so the queue can move out of the god class while every call
 * site and every timing rule stays the same. The channel keeps thin delegates
 * (`speak`, `pumpSpeech`, …) so internal callers did not change.
 */
import { trace } from '../shared/debug.js'
import { unwrap } from '../shared/remote.js'

/**
 * Short synthesized phrases remembered across calls (fillers, greetings).
 *
 * A phone call repeats the same handful of placeholder lines; synthesizing
 * them once at call start turns "say something while the model thinks" from
 * a second of dead air into an instantly playable buffer.
 */
export const audioCache = new Map()
/** Longest text kept in the phrase cache; replies themselves are not cached. */
export const CACHE_MAX_CHARS = 48
/** Upper bound on cached phrases so a long call cannot grow without limit. */
const CACHE_MAX_ENTRIES = 24
/** Monotonic identity for one speech job's scheduled audio. */
let speechJobSeq = 0

/**
 * Remember one synthesized phrase for a later call.
 * @param {string} key - voice and text identity.
 * @param {object[]} chunks - audio chunks in playback order.
 */
export function rememberPhrase(key, chunks) {
  if (chunks.length === 0) return
  if (audioCache.has(key)) audioCache.delete(key)
  audioCache.set(key, chunks)
  while (audioCache.size > CACHE_MAX_ENTRIES) {
    audioCache.delete(audioCache.keys().next().value)
  }
}

/**
 * Queue one sentence for synthesis and playback.
 *
 * Synthesis requests start immediately, up to two sentences ahead of
 * playback, while playback itself stays strictly ordered. A two-sentence
 * answer therefore no longer pays for the second request only after the
 * first has finished streaming. Short canonical phrases are served from
 * the cache filled at call start.
 * @param {any} channel - the live voice channel.
 * @param {string} text - sentence to speak.
 * @param {'answer'|'filler'} [kind] - answer audio updates the latency
 *   readout; filler audio does not.
 * @returns {Promise<void>} resolves when this sentence played or was cut.
 */
export function speak(channel, text, kind = 'answer') {
  const trimmed = text.trim()
  if (trimmed === '' || channel.speaker === null) return Promise.resolve()
  const key = channel.phraseKey(trimmed)
  const job = {
    text: trimmed,
    kind,
    key,
    cacheable: trimmed.length <= CACHE_MAX_CHARS,
    tag: (speechJobSeq += 1),
    generation: channel.speakGeneration,
    controller: new AbortController(),
    chunks: [],
    done: false,
    failure: null,
    producerStarted: false,
    waiters: [],
  }
  job.promise = new Promise(resolve => { job.resolve = resolve })
  channel.jobs.push(job)
  if (kind === 'filler') channel.fillerJob = job
  const cached = audioCache.get(key)
  if (cached !== undefined) {
    job.chunks = cached.slice()
    job.done = true
    trace('speech:cache-hit')
  }
  pumpSpeech(channel)
  return job.promise
}

/**
 * Wake whoever waits on one job: the player, or the producer idle slot.
 * @param {object} job - queued sentence.
 */
export function wakeJob(job) {
  const waiters = job.waiters
  job.waiters = []
  for (const resolve of waiters) resolve()
}

/**
 * Wait for the next chunk of one job or for its completion.
 * @param {object} job - queued sentence.
 * @param {number} consumed - chunks of this job already played.
 * @returns {Promise<void>} resolved when more audio or completion is known.
 */
export function nextChunk(job, consumed) {
  if (job.chunks.length > consumed || job.done) return Promise.resolve()
  return new Promise(resolve => job.waiters.push(resolve))
}

/**
 * Start synthesis for the jobs close enough to playback to matter.
 * @param {any} channel - the live voice channel.
 */
export function pumpSpeech(channel) {
  for (let index = 0; index < channel.jobs.length && index < 2; index += 1) {
    startJob(channel, channel.jobs[index])
  }
  if (channel.playerRunning) return
  channel.playerRunning = true
  void playJobs(channel)
}

/**
 * Start the synthesis request for one job.
 * @param {any} channel - the live voice channel.
 * @param {object} job - queued sentence.
 */
export function startJob(channel, job) {
  if (job.producerStarted || job.done || channel.speaker === null) return
  job.producerStarted = true
  const speech = channel.speech()
  if (speech === null) {
    job.failure = new Error('no speech service')
    job.done = true
    wakeJob(job)
    return
  }
  let stream
  try {
    // A stream method returns a stream handle, not a plain async iterable:
    // unwrap a Remote result envelope before consuming the audio chunks.
    stream = unwrap(speech.synthesize(channel.synthesisRequest(job.text), job.controller.signal))
  } catch (error) {
    job.failure = error
    job.done = true
    wakeJob(job)
    trace(`speak:rejected ${String(error?.message ?? error).slice(0, 120)}`)
    return
  }
  void (async () => {
    try {
      for await (const chunk of stream) {
        if (job.generation !== channel.speakGeneration || job.controller.signal.aborted) break
        if (!chunk?.audio) continue
        job.chunks.push(chunk)
        wakeJob(job)
      }
    } catch (error) {
      if (job.generation === channel.speakGeneration) {
        job.failure = error
        trace(`speak:failed ${String(error?.message ?? error).slice(0, 120)}`)
      }
    } finally {
      job.done = true
      // Only complete phrases enter the cache; a cancelled attempt must
      // not become the next turn's audio.
      if (job.failure === null && job.cacheable && job.chunks.length > 0 && !job.controller.signal.aborted) {
        rememberPhrase(job.key, job.chunks)
      }
      wakeJob(job)
      // Starting the next request here overlaps its first audio with the
      // tail of the sentence already playing.
      pumpSpeech(channel)
    }
  })()
}

/**
 * Play queued jobs in submit order while their producers run in parallel.
 * @param {any} channel - the live voice channel.
 * @returns {Promise<void>} resolves when the queue drains.
 */
export async function playJobs(channel) {
  const generation = channel.callGeneration
  try {
    while (channel.jobs.length > 0 && generation === channel.callGeneration) {
      const job = channel.jobs[0]
      if (job.generation !== channel.speakGeneration || channel.speaker === null) {
        channel.jobs.shift()
        continue
      }
      startJob(channel, job)
      channel.enterSpeaking()
      let index = 0
      try {
        while (
          job.generation === channel.speakGeneration
          && generation === channel.callGeneration
          && channel.speaker !== null
        ) {
          if (index < job.chunks.length) {
            const chunk = job.chunks[index]
            index += 1
            try {
              channel.speaker.append(chunk.audio, Number(chunk.sampleRate ?? channel.catalog?.sampleRate ?? 24000), job.tag)
            } catch (error) {
              // A malformed provider chunk must drop this sentence, not
              // wedge the queue or surface as an unhandled rejection.
              job.failure = error
              trace(`playback:dropped ${String(error?.message ?? error).slice(0, 120)}`)
              break
            }
            // The echo canceller needs a moment to converge after our own
            // audio starts; frames inside this window never barge in.
            channel.lastPlaybackAt = Date.now()
            if (index === 1) channel.playbackGuardUntil = Date.now() + 150
            if (job.kind === 'answer') channel.markFirstAudio()
            channel.scheduleSettle()
            continue
          }
          if (job.done) break
          // A provider stream that never yields would otherwise hold the
          // call in "speaking" until the user hangs up.
          const stalled = await channel.withDeadline(nextChunk(job, index), 20000, 'timeout')
          if (stalled === 'timeout') {
            job.failure = new Error('tts stall')
            trace('speak:stalled')
            break
          }
        }
      } finally {
        // A barge-in clears the queue; only remove this job when the queue
        // still starts with it, or a fresh turn would lose its first job.
        if (channel.jobs[0] === job) channel.jobs.shift()
        if (!job.done) {
          try { job.controller.abort() } catch { /* already gone */ }
        }
        job.resolve?.()
      }
      pumpSpeech(channel)
    }
  } finally {
    channel.playerRunning = false
    // A hang-up runs stop() first and leaves a null speaker; a late
    // continuation must never publish `listening` over the idle card.
    if (
      generation === channel.callGeneration
      && channel.speaker !== null
      && !channel.awaiting
      && !channel.speaker.playing
    ) {
      channel.update({ phase: 'listening' })
    }
  }
}
