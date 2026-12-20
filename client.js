var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/shared/constants.js
var STORAGE = {
  settings: "dsh.voice-global.settings",
  window: "dsh.voice-global.window",
  debug: "dsh.voice-global.debug"
};
var VOICE_WORKSPACE_TITLE = "语音频道";
var BUS_EVENTS = {
  settingsChanged: "voice-global:settings-changed",
  entryFailed: "voice-global:entry-failed",
  showWindow: "voice-global:show-window",
  skinChanged: "voice-global:skin-changed"
};
var SLOTS = {
  composer: "conversation.input.activity",
  sidebar: "sidebar.session.action",
  settings: "settings.section"
};
var CLIENT_INJECT = ["slots", "sessions", "remote", "remote.credentials"];
var LOG_TAG = "voice-global";
var PREROLL_MS = 320;
var CALIBRATION_MS = 250;
var FILLER_MIN_INTERVAL_MS = 25e3;
var DEFAULT_MAX_TEXT = 600;
var VOICE_TEST_TEXT = "你好，这是一段语音测试。";
var VOICE_TEST_TIMEOUT_MS = 15e3;

// src/bus.js
var BUS = BUS_EVENTS;
function createBus(target = globalThis.window) {
  return {
    /**
     * Dispatch one event. No payload keeps the old plain `Event`, which is
     * what every current listener expects.
     * @param {string} name - event name from C6.
     * @param {unknown} [payload] - optional detail for future listeners.
     */
    emit(name, payload) {
      if (payload === void 0) {
        target.dispatchEvent(new Event(name));
        return;
      }
      target.dispatchEvent(new CustomEvent(name, { detail: payload }));
    },
    /**
     * Listen for one event.
     * @param {string} name - event name from C6.
     * @param {EventListener} listener - handler.
     * @returns {() => void} unsubscribe.
     */
    on(name, listener) {
      target.addEventListener(name, listener);
      return () => target.removeEventListener(name, listener);
    },
    /**
     * Remove one listener.
     * @param {string} name - event name from C6.
     * @param {EventListener} listener - handler.
     */
    off(name, listener) {
      target.removeEventListener(name, listener);
    }
  };
}
var appBus = createBus();

// src/audio/endpoint.js
var DEFAULTS = {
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
  echoTailMs: 250
};
function createEndpointDetector(options = {}) {
  const config2 = { ...DEFAULTS, ...options };
  let noiseFloor = Infinity;
  let silentMs = 0;
  let voicedMs = 0;
  let elapsedMs = 0;
  const onsetThreshold = (threshold) => {
    const floor = Number.isFinite(noiseFloor) ? noiseFloor : 0;
    return Math.min(threshold * config2.onsetCapRatio, Math.max(threshold, floor * config2.onsetFloorRatio));
  };
  const releaseThreshold = (threshold, onset) => {
    const floor = Number.isFinite(noiseFloor) ? noiseFloor : 0;
    return Math.min(onset * config2.releaseCapRatio, Math.max(threshold * config2.releaseRatio, floor * config2.releaseFloorRatio));
  };
  const trackNoise = ({ level, threshold, nowMs, calibrationEnd, playing }) => {
    if (playing) return;
    if (nowMs < calibrationEnd) {
      if (level < threshold * 4) noiseFloor = Math.min(noiseFloor, level);
      return;
    }
    if (!Number.isFinite(noiseFloor)) {
      if (level <= threshold) noiseFloor = level;
      return;
    }
    if (level < noiseFloor) {
      noiseFloor = level;
      return;
    }
    if (level >= onsetThreshold(threshold)) return;
    noiseFloor += (level - noiseFloor) * config2.noiseAlpha;
  };
  const push = (frame) => {
    const {
      level,
      frameMs,
      nowMs,
      recording,
      threshold,
      silenceMs: silenceLimit,
      minSpeechMs,
      maxUtteranceMs,
      calibrationEnd,
      playing,
      speaking,
      playbackGuardUntil,
      lastPlaybackAt
    } = frame;
    if (!recording) trackNoise({ level, threshold, nowMs, calibrationEnd, playing });
    const onset = onsetThreshold(threshold);
    const release = releaseThreshold(threshold, onset);
    const voiced = recording ? level > release : level > onset;
    if (recording) {
      elapsedMs += frameMs;
      if (voiced) silentMs = 0;
      else silentMs += frameMs;
      let event = "none";
      if (elapsedMs >= maxUtteranceMs) event = "max-length";
      else if (silentMs >= silenceLimit) event = "endpoint";
      return { event, voiced, level, silentMs, voicedMs, elapsedMs, onset, release };
    }
    if (nowMs < calibrationEnd) {
      return { event: "none", voiced, level, silentMs, voicedMs, elapsedMs, onset, release };
    }
    const echoWindow = playing || nowMs - lastPlaybackAt < config2.echoTailMs;
    const bargeBar = echoWindow ? onset * config2.bargeInRatio : onset;
    if (level > bargeBar) voicedMs += frameMs;
    else voicedMs = 0;
    if (nowMs < playbackGuardUntil) voicedMs = 0;
    const needed = echoWindow ? Math.max(minSpeechMs, config2.bargeInMinMs) : Math.max(minSpeechMs, config2.onsetMinMs);
    if (voicedMs < needed) {
      return { event: "none", voiced, level, silentMs, voicedMs, elapsedMs, onset, release };
    }
    return {
      event: playing || speaking ? "barge-in" : "onset",
      voiced,
      level,
      silentMs,
      voicedMs,
      elapsedMs,
      onset,
      release
    };
  };
  return {
    /** @returns {number} learned room level. */
    get noiseFloor() {
      return noiseFloor;
    },
    /** @returns {number} silence accumulated in the open turn. */
    get silentMs() {
      return silentMs;
    },
    /** @returns {number} voiced time accumulated while waiting for onset. */
    get voicedMs() {
      return voicedMs;
    },
    /** @returns {number} length of the open turn. */
    get elapsedMs() {
      return elapsedMs;
    },
    onsetThreshold,
    releaseThreshold,
    /** Forget the room and every counter, for a fresh call. */
    reset() {
      noiseFloor = Infinity;
      silentMs = 0;
      voicedMs = 0;
      elapsedMs = 0;
    },
    /** Zero the per-utterance counters, keeping the learned room. */
    resetUtterance() {
      silentMs = 0;
      voicedMs = 0;
      elapsedMs = 0;
    },
    push
  };
}

// src/audio/context.js
var audioRuntime = { context: null };
function sharedAudioContext2() {
  if (audioRuntime.context === null || audioRuntime.context.state === "closed") audioRuntime.context = new AudioContext();
  if (audioRuntime.context.state === "suspended") void audioRuntime.context.resume();
  return audioRuntime.context;
}
function bytesOf(value) {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}
function base64Of(bytes) {
  let binary = "";
  const step = 32768;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}
function floatOfPcm16(bytes) {
  const count = bytes.length >> 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
}
function resample(input, from, to) {
  if (from === to || input.length === 0) return input;
  const ratio = from / to;
  const length = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(input.length - 1, left + 1);
    const weight = position - left;
    out[i] = input[left] * (1 - weight) + input[right] * weight;
  }
  return out;
}
function wavOf(samples, rate) {
  const pcm = resample(samples, rate, 16e3);
  const bytes = new Uint8Array(44 + pcm.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16e3, true);
  view.setUint32(28, 32e3, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
  }
  return base64Of(bytes);
}
function wavOfFrames(frames, rate) {
  let total = 0;
  for (const frame of frames) total += frame.length;
  const samples = new Float32Array(total);
  let offset = 0;
  for (const frame of frames) {
    samples.set(frame, offset);
    offset += frame.length;
  }
  return wavOf(samples, rate);
}
function loudness(frame) {
  let sum = 0;
  for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i];
  return Math.sqrt(sum / frame.length);
}

// src/audio/speaker.js
var Speaker = class {
  /**
   * @param {number} volume - initial playback volume, 0 through 1.
   */
  constructor(volume) {
    this.volume = volume;
    this.context = null;
    this.cursor = 0;
    this.sources = /* @__PURE__ */ new Map();
    this.onIdle = null;
  }
  /** @returns {AudioContext} a running context, created on first use. */
  contextOf() {
    this.context = sharedAudioContext2();
    return this.context;
  }
  /**
   * Append one base64 PCM16 chunk to the playback queue.
   * @param {string} audio - base64 PCM16 mono audio.
   * @param {number} rate - sample rate of the chunk.
   * @param {number} [tag] - owning speech job, so it can be cut on its own.
   * @param {'answer'|'filler'|''} [kind] - what this audio is, so the call can
   *   tell a placeholder from the answer.
   * @returns {boolean} whether audio was actually scheduled.
   */
  append(audio, rate, tag = 0, kind = "") {
    const samples = floatOfPcm16(bytesOf(audio));
    if (samples.length === 0) return false;
    const context = this.contextOf();
    const buffer = context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = this.volume;
    source.connect(gain);
    gain.connect(context.destination);
    const start2 = Math.max(context.currentTime + 0.02, this.cursor);
    source.start(start2);
    this.cursor = start2 + buffer.duration;
    this.sources.set(source, { source, gain, tag, kind });
    source.onended = () => {
      this.sources.delete(source);
      try {
        gain.disconnect();
      } catch {
      }
      if (this.sources.size === 0) this.onIdle?.();
    };
    return true;
  }
  /**
   * What kind of audio is currently queued or playing.
   *
   * An answer wins over a placeholder if both somehow overlap: the user is
   * hearing the answer, not the acknowledgement.
   * @returns {'answer'|'filler'|''} the active kind, empty when silent.
   */
  activeKind() {
    let filler = false;
    for (const entry of this.sources.values()) {
      if (entry.kind === "answer") return "answer";
      if (entry.kind === "filler") filler = true;
    }
    return filler ? "filler" : "";
  }
  /** @returns {boolean} whether audio is still queued or playing. */
  get playing() {
    return this.sources.size > 0;
  }
  /** @returns {number} seconds of audio still queued or playing. */
  get remaining() {
    if (this.context === null) return 0;
    return Math.max(0, this.cursor - this.context.currentTime);
  }
  /**
   * Drop only the audio scheduled for one speech job.
   *
   * A cached filler is appended in one burst, so by the time the real answer
   * arrives the speaker queue no longer knows the job; the tag is what lets
   * the placeholder stop while the previous turn's audio and the incoming
   * answer stay untouched.
   * @param {number} tag - speech job identity.
   */
  stopTag(tag) {
    if (tag === 0) return;
    const now = this.context?.currentTime ?? 0;
    for (const [source, entry] of this.sources) {
      if (entry.tag !== tag) continue;
      try {
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setValueAtTime(entry.gain.gain.value, now);
        entry.gain.gain.linearRampToValueAtTime(0, now + 0.025);
        source.stop(now + 0.03);
      } catch {
      }
      this.sources.delete(source);
    }
  }
  /** Drop everything queued, for barge-in or hang-up. */
  stop() {
    const now = this.context?.currentTime ?? 0;
    for (const { source, gain } of this.sources.values()) {
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.025);
        source.stop(now + 0.03);
      } catch {
      }
    }
    this.sources.clear();
    this.cursor = 0;
  }
  /** Release playback resources; the page-wide context stays warm. */
  dispose() {
    this.stop();
    this.onIdle = null;
    this.context = null;
  }
};

// src/shared/debug.js
function trace(message) {
  if (globalThis.localStorage?.getItem(STORAGE.debug) !== "1") return;
  globalThis.__vgTrace = globalThis.__vgTrace ?? [];
  globalThis.__vgTrace.push(message);
  console.info(`[${LOG_TAG}] ${message}`);
}

// src/shared/errors.js
var STAGE_LABELS = {
  asr: "识别",
  tts: "合成",
  session: "会话",
  microphone: "麦克风",
  speech: "语音服务"
};
function failureParts(error51) {
  const code = String(error51?.code ?? error51?.error?.code ?? "");
  const details = error51?.details ?? error51?.data ?? error51?.error?.details ?? error51?.error?.data ?? {};
  const message = String(error51?.message ?? error51?.error?.message ?? "");
  return { code, details: details && typeof details === "object" ? details : {}, message };
}
function failureReason(code, details) {
  if (code === "missing-credentials") return "未配置语音凭据";
  if (code === "invalid-request") return null;
  if (code === "speech-not-mounted") return "语音服务没连上";
  if (code === "provider-failed") {
    if (details?.at === "catalog") return "读不到语音配置";
    const reason = String(details?.reason ?? "");
    if (reason === "rejected") return "请求被拒绝（凭据或额度）";
    if (reason === "network") return "网络失败";
    if (reason === "timeout") return "请求超时";
    if (reason === "protocol") return "服务返回异常";
    if (reason === "audio" || reason === "text" || reason === "voice") return "请求参数被拒绝";
    return "服务返回异常";
  }
  return "服务返回异常";
}
function describeFailure(stage, error51) {
  const { code, details } = failureParts(error51);
  const reason = failureReason(code, details);
  if (reason === null) return null;
  const label = STAGE_LABELS[stage] ?? "语音服务";
  return {
    code,
    details,
    stage,
    reason,
    message: `${label}失败 · ${reason}`
  };
}
function unwrapRemote(value) {
  if (value && typeof value === "object" && "ok" in value) {
    if (!value.ok) {
      const failure = value.error ?? {};
      const error51 = new Error(String(failure.code ?? "remote failure"));
      error51.code = failure.code;
      error51.details = failure.details ?? failure.data ?? {};
      throw error51;
    }
    return value.value;
  }
  return value;
}

// src/shared/remote.js
function unwrap(value) {
  return unwrapRemote(value);
}
var speechHolder = { service: null };
var personalHolder = { service: null };
function remoteService(ctx, name) {
  try {
    const namespaces = ctx?.remote?.namespaces;
    if (!namespaces) return null;
    const entry = namespaces instanceof Map ? namespaces.get(name) : namespaces[name];
    return entry?.service ?? null;
  } catch {
    return null;
  }
}

// src/speech/tts.js
var audioCache = /* @__PURE__ */ new Map();
var CACHE_MAX_CHARS = 48;
var CACHE_MAX_ENTRIES = 24;
var speechJobSeq = 0;
function rememberPhrase(key, chunks) {
  if (chunks.length === 0) return;
  if (audioCache.has(key)) audioCache.delete(key);
  audioCache.set(key, chunks);
  while (audioCache.size > CACHE_MAX_ENTRIES) {
    audioCache.delete(audioCache.keys().next().value);
  }
}
function speak(channel, text, kind = "answer") {
  const trimmed = text.trim();
  if (trimmed === "" || channel.speaker === null) return Promise.resolve();
  const key = channel.phraseKey(trimmed);
  const job = {
    text: trimmed,
    kind,
    key,
    cacheable: trimmed.length <= CACHE_MAX_CHARS,
    tag: speechJobSeq += 1,
    generation: channel.speakGeneration,
    controller: new AbortController(),
    chunks: [],
    done: false,
    failure: null,
    producerStarted: false,
    /** Whether any chunk of this job has actually been scheduled. */
    scheduled: false,
    waiters: []
  };
  job.promise = new Promise((resolve) => {
    job.resolve = resolve;
  });
  channel.jobs.push(job);
  if (kind === "filler") channel.fillerJob = job;
  const cached2 = audioCache.get(key);
  if (cached2 !== void 0) {
    job.chunks = cached2.slice();
    job.done = true;
    trace("speech:cache-hit");
  }
  pumpSpeech(channel);
  return job.promise;
}
function activeKind(channel) {
  const speaker = channel.speaker;
  if (speaker === null || speaker === void 0) return "";
  if (typeof speaker.activeKind === "function") return speaker.activeKind() || "";
  return speaker.playing ? channel.state.speakingKind || "" : "";
}
function syncAudioState(channel) {
  const kind = activeKind(channel);
  if ((channel.state.speakingKind || "") !== kind) channel.update({ speakingKind: kind });
  if (kind === "" && channel.state.phase === "speaking") {
    if (channel.awaiting) channel.update({ phase: "thinking" });
    else channel.update({ phase: "listening" });
  }
  return kind;
}
function onAudioScheduled(channel, job) {
  channel.update({ speakingKind: job.kind });
  if (job.kind !== "answer") return;
  channel.markFirstAudio();
  channel.enterSpeaking();
}
function failSpeechJob(channel, job, error51) {
  if (job.kind !== "answer") return;
  if (channel.ttsFailureReported) return;
  channel.ttsFailureReported = true;
  channel.muted = true;
  channel.clearFiller();
  channel.cutSpeech();
  channel.stopWaitClock();
  channel.closeTurn();
  channel.awaiting = false;
  if (channel.autoMuted) channel.setAutoMuted(false);
  channel.report("tts", error51);
}
function wakeJob(job) {
  const waiters = job.waiters;
  job.waiters = [];
  for (const resolve of waiters) resolve();
}
function nextChunk(job, consumed) {
  if (job.chunks.length > consumed || job.done) return Promise.resolve();
  return new Promise((resolve) => job.waiters.push(resolve));
}
function pumpSpeech(channel) {
  for (let index = 0; index < channel.jobs.length && index < 2; index += 1) {
    startJob(channel, channel.jobs[index]);
  }
  if (channel.playerRunning) return;
  channel.playerRunning = true;
  void playJobs(channel);
}
function startJob(channel, job) {
  if (job.producerStarted || job.done || channel.speaker === null) return;
  job.producerStarted = true;
  const speech = channel.speech();
  if (speech === null) {
    job.failure = new Error("no speech service");
    job.done = true;
    wakeJob(job);
    trace("speak:no-service");
    failSpeechJob(channel, job, job.failure);
    return;
  }
  const marks = channel.turnMarks;
  if (job.kind === "answer" && marks !== null && marks !== void 0 && marks.synthAt === void 0) {
    marks.synthAt = Date.now();
  }
  trace(`speech:synth ${job.kind} ${marks?.endAt !== void 0 ? Date.now() - marks.endAt : 0}`);
  let stream;
  try {
    stream = unwrap(speech.synthesize(channel.synthesisRequest(job.text), job.controller.signal));
  } catch (error51) {
    job.failure = error51;
    job.done = true;
    wakeJob(job);
    trace(`speak:rejected ${String(error51?.message ?? error51).slice(0, 120)}`);
    failSpeechJob(channel, job, error51);
    return;
  }
  void (async () => {
    try {
      for await (const chunk of stream) {
        if (job.generation !== channel.speakGeneration || job.controller.signal.aborted) break;
        if (!chunk?.audio) continue;
        job.chunks.push(chunk);
        wakeJob(job);
      }
    } catch (error51) {
      if (job.generation === channel.speakGeneration && !job.controller.signal.aborted) {
        job.failure = error51;
        trace(`speak:failed ${String(error51?.message ?? error51).slice(0, 120)}`);
        failSpeechJob(channel, job, error51);
      }
    } finally {
      job.done = true;
      if (job.failure === null && job.cacheable && job.chunks.length > 0 && !job.controller.signal.aborted) {
        rememberPhrase(job.key, job.chunks);
      }
      wakeJob(job);
      pumpSpeech(channel);
    }
  })();
}
async function playJobs(channel) {
  const token = channel.generation.currentToken();
  try {
    while (channel.jobs.length > 0 && !token.isStale()) {
      const job = channel.jobs[0];
      if (job.generation !== channel.speakGeneration || channel.speaker === null) {
        channel.jobs.shift();
        continue;
      }
      startJob(channel, job);
      let index = 0;
      try {
        while (job.generation === channel.speakGeneration && !token.isStale() && channel.speaker !== null) {
          if (index < job.chunks.length) {
            const chunk = job.chunks[index];
            index += 1;
            let scheduled;
            try {
              scheduled = channel.speaker.append(
                chunk.audio,
                Number(chunk.sampleRate ?? channel.catalog?.sampleRate ?? 24e3),
                job.tag,
                job.kind
              );
            } catch (error51) {
              job.failure = error51;
              trace(`playback:dropped ${String(error51?.message ?? error51).slice(0, 120)}`);
              failSpeechJob(channel, job, error51);
              break;
            }
            if (scheduled === false) continue;
            channel.lastPlaybackAt = Date.now();
            if (!job.scheduled) {
              job.scheduled = true;
              channel.playbackGuardUntil = Date.now() + 150;
              const marks = channel.turnMarks;
              trace(`speech:audio-scheduled ${job.kind} ${marks?.endAt !== void 0 ? Date.now() - marks.endAt : 0}`);
              channel.onAudioScheduled(job);
            }
            channel.scheduleSettle();
            continue;
          }
          if (job.done) break;
          const stalled = await channel.withDeadline(nextChunk(job, index), 2e4, "timeout");
          if (stalled === "timeout") {
            job.failure = new Error("tts stall");
            trace("speak:stalled");
            failSpeechJob(channel, job, job.failure);
            break;
          }
        }
      } finally {
        if (channel.jobs[0] === job) channel.jobs.shift();
        if (!job.done) {
          try {
            job.controller.abort();
          } catch {
          }
        }
        job.resolve?.();
      }
      pumpSpeech(channel);
    }
  } finally {
    channel.playerRunning = false;
    if (channel.speaker !== null) syncAudioState(channel);
    if (!token.isStale() && channel.speaker !== null && !channel.awaiting && !channel.speaker.playing && channel.state.phase !== "error") {
      channel.update({ phase: "listening" });
    }
  }
}

// src/shared/settings.js
var DEFAULT_SETTINGS = {
  hotkey: "Alt+V",
  sessionTitle: VOICE_WORKSPACE_TITLE,
  // The composer phone button, the entry the retired `voice-call` plugin
  // used to own: one handler in every conversation, and it starts this
  // channel instead of that plugin's per-session call.
  composerEntry: true,
  volume: 1,
  // About 0.9 s: long enough for a natural pause between clauses to stay
  // inside the same turn, short enough not to feel like the call stopped
  // listening. Endpointing only counts silence; no extra timer is added after.
  silenceMs: 900,
  threshold: 0.012,
  minSpeechMs: 200,
  maxUtteranceMs: 14e3,
  maxChars: 600,
  // 0 waits for the first complete sentence (a terminator) before speaking,
  // so a piece ending on a comma is never sent to synthesis on its own.
  // A positive value is a user's opt-in eager first piece (old behaviour).
  firstChunkChars: 0,
  // While the end-of-speech timer is still running, recognition can already
  // be asked to transcribe the audio captured so far. If speaking resumes
  // the guess is thrown away; if it does not, the transcript is ready by the
  // time the utterance closes. 0 disables the speculative request.
  prefillSilenceMs: 250,
  // A slow model gets a short spoken placeholder after this long. The clip
  // is synthesized at call start and cached, so the filler itself adds no
  // delay to first sound. It is deliberately rarer than the old 1.5 s:
  // hearing the same acknowledgement every turn felt mechanical. 0 disables.
  fillerDelayMs: 2800,
  // While the agent is thinking or running tools, drop microphone frames so
  // a side conversation cannot interrupt the turn. The mic reopens when the
  // turn ends or when the agent explicitly asks the user something.
  autoMuteWhileThinking: true,
  // auto follows the Host theme (the default: the bar should look like DSH);
  // night / paper force one surface regardless of it.
  skin: "auto",
  /** 0 speaks the whole reply; a positive number caps it. */
  maxSpokenSentences: 0,
  inputDevice: "",
  // Empty: the voice session uses the normal agent, and the Host's own call
  // prompt (opened through personalAgent.call) supplies the spoken style.
  agentPreset: "",
  /** TTS voice overrides; empty means "use whatever the speech plugin saved". */
  speaker: "",
  speechRate: 0,
  pitch: 0,
  style: "natural"
};
function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE.settings) ?? "{}");
    const settings = { ...DEFAULT_SETTINGS, ...stored && typeof stored === "object" ? stored : {} };
    if (stored?.spokenCapVersion !== 2 && settings.maxSpokenSentences === 2) {
      settings.maxSpokenSentences = 0;
    }
    return settings;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  if ("maxSpokenSentences" in patch) next.spokenCapVersion = 2;
  localStorage.setItem(STORAGE.settings, JSON.stringify(next));
  return next;
}
function loadStoredSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE.settings) ?? "{}");
    return stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}
var PACING_DEFAULTS = Object.freeze({ silenceMs: 900, firstChunkChars: 0 });
function pacingPromptPending() {
  const stored = loadStoredSettings();
  return stored.silenceMs === 400 && stored.firstChunkChars === 10 && stored.pacingChoice === void 0;
}
function acceptPacingDefaults() {
  trace("pacing:choice accepted");
  return saveSettings({ ...PACING_DEFAULTS, pacingChoice: "accepted" });
}
function keepPacing() {
  trace("pacing:choice kept");
  const stored = loadStoredSettings();
  const next = { ...stored, pacingChoice: "kept" };
  localStorage.setItem(STORAGE.settings, JSON.stringify(next));
  return loadSettings();
}

// src/shared/i18n.js
var ZH = typeof navigator !== "undefined" && /^zh/i.test(navigator.language || "");
var t = (zh, en) => ZH ? zh : en;

// src/ui/format.js
function clockText(total) {
  const seconds = Math.max(0, Math.floor(Number(total) || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

// src/ui/design/panel.js
var PANEL = `/* 设置页面板 · 结构层
   一份标记，三套气质：差异全部落在 tokens.css 的变量和文末的方向覆盖里。 */

/* 组件自带盒模型，脱离设计板也能像素一致（插件里只在面板内部生效，不外泄） */
.sp, .sp *, .sp *::before, .sp *::after,
.err, .err *, .err *::before, .err *::after { box-sizing: border-box; }

.sp {
  box-sizing: border-box;
  width: 610px;   /* = DSH 设置弹窗里插件槽位实测宽 */
  min-height: 620px;
  display: flex;
  flex-direction: column;
  background: var(--bg-panel);
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  box-shadow: 0 24px 60px -40px rgba(0, 0, 0, .45);
  color: var(--ink);
  font-family: var(--font);
  font-size: var(--fs-body);
  line-height: var(--lh-body);
  overflow: hidden;
  text-align: left;
}

/* ---------- 页头：标题 + 状态徽章 + 未保存计数 + 唯一的保存按钮 ---------- */
.sp-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px var(--pad-card);
  background: var(--bg-panel);
  border-bottom: 1px solid var(--line);
}
.sp-title { margin: 0; font-size: var(--fs-title); font-weight: 600; letter-spacing: -.01em; }

/* 页头唯一的状态区（D16）：脏计数、保存结果、自检结果都在这一个位置，不并列第二块 */
.sp-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: var(--fs-meta);
  color: var(--ink-2);
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sp-status::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.sp-status[data-state="dirty"] { color: var(--warn); }
.sp-status[data-state="partial"] { color: var(--bad); background: var(--bad-soft); }
.sp-status[data-state="saved"] { color: var(--ink-2); }
.sp-status[data-state="ok"] { color: var(--ok); }
.sp-status[data-state="fail"] { color: var(--bad); }
.sp-status[data-expandable="true"] { cursor: pointer; padding-right: 7px; }
.sp-status[data-expandable="true"]:hover { background: var(--surface-2); }
.sp-status:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
.sp-status .sp-chev { font-size: 12px; opacity: .75; margin-left: 1px; }

.sp-status-wrap { position: relative; display: inline-flex; min-width: 0; }
/* 半成功时展开的明细：挂在状态区下面，不另开状态位 */
.sp-status-pop {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  width: 340px;
  z-index: 5;
  padding: 8px;
  display: grid;
  gap: 2px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: var(--shadow-card);
  font-size: var(--fs-meta);
}
.sp-status-pop.static { position: static; box-shadow: none; width: 100%; }
.sp-status-pop-head { padding: 2px 6px 6px; color: var(--ink-3); }
.sp-status-pop ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.sp-status-pop li { display: flex; gap: 8px; padding: 5px 6px; border-radius: 6px; line-height: 1.5; color: var(--ink-2); }
.sp-status-pop li b { font-weight: 500; color: var(--ink); }
.sp-status-pop li span { color: var(--ink-3); }
.sp-status-pop li[data-ok="false"] { color: var(--bad); background: var(--bad-soft); }
.sp-status-pop li[data-ok="false"] b { color: var(--bad); }
.sp-status-pop li[data-ok="false"] span { color: var(--bad); opacity: .85; }

.sp-save { margin-left: auto; display: flex; align-items: center; gap: 10px; }
.sp-dirty {
  font-size: var(--fs-meta);
  color: var(--warn);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.sp-dirty[hidden] { display: none; }

/* ---------- 按钮 ---------- */
.sp-btn {
  height: 30px;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-ctl);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-body);
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease);
}
.sp-btn:hover { background: var(--surface-2); }
.sp-btn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.sp-btn.primary {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: transparent;
  font-weight: 500;
}
.sp-btn.primary:hover { filter: brightness(1.06); }
.sp-btn.sm { height: 26px; padding: 0 10px; font-size: var(--fs-meta); }
.sp-btn:disabled { opacity: 1; cursor: default; }
.sp-btn.primary:disabled {
  background: var(--surface-2);
  color: var(--ink-3);
  border-color: var(--line);
  font-weight: 400;
}
.sp-btn:not(.primary):disabled { color: var(--ink-3); background: transparent; }

/* ---------- 三个分组 ---------- */
.sp-tabs {
  flex: none;
  display: flex;
  gap: 4px;
  padding: 6px var(--pad-card) 0;
  background: var(--bg-panel);
  border-bottom: 1px solid var(--line);
}
.sp-tab {
  height: 34px;
  padding: 0 12px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: var(--fs-body);
  cursor: pointer;
  white-space: nowrap;
}
.sp-tab[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--ink); font-weight: 500; }
.sp-tab:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }

.sp-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--gap-card);
  padding: var(--pad-card);
  background: var(--bg-canvas);
  scrollbar-width: thin;
}

/* ---------- 卡片 ---------- */
.sp-card {
  background: var(--surface);
  border: var(--border-card);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}
.sp-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 var(--pad-card);
  border-bottom: 1px solid var(--line);
}
.sp-card-head h3 { margin: 0; font-size: var(--fs-h3); font-weight: 600; }
.sp-card-head + .sp-check { border-top: 0; }
.sp-card-note {
  margin-left: auto;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* ---------- 行 ---------- */
.sp-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: var(--row-h);
  padding: 8px var(--pad-card);
}
.sp-row + .sp-row,
.sp-row + .sp-more,
.sp-more + .sp-row { border-top: 1px solid var(--line); }
.sp-key { width: 104px; flex: none; font-size: var(--fs-body); color: var(--ink); }
.sp-key small { display: block; margin-top: 2px; font-size: var(--fs-meta); color: var(--ink-3); line-height: 1.45; }
.sp-ctl { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sp-val {
  margin-left: auto;
  font-size: var(--fs-meta);
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.sp-input {
  height: 30px;
  flex: 1;
  min-width: 0;
  padding: 0 10px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-ctl);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-body);
}
.sp-input::placeholder { color: var(--ink-3); }
.sp-input:focus { outline: 2px solid var(--focus); outline-offset: 1px; border-color: transparent; }

/* 段选 */
.sp-seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-ctl);
  background: var(--surface-2);
}
.sp-seg button {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: calc(var(--radius-ctl) - 2px);
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: var(--fs-meta);
  cursor: pointer;
}
.sp-seg button[aria-pressed="true"] {
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .12);
  font-weight: 500;
}

/* 事实标签：已配置 / 未配置 */
.sp-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: var(--fs-meta);
  white-space: nowrap;
}
.sp-tag::before { content: ""; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.sp-tag[data-ok="true"] { color: var(--ok); }
.sp-tag[data-ok="false"] { color: var(--bad); }

/* ---------- 自检 ---------- */
.sp-check {
  padding: var(--pad-card);
  border-top: 1px solid var(--line);
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.sp-check-head { display: flex; align-items: flex-start; gap: 12px; }
.sp-check-copy { flex: 1; min-width: 0; }
.sp-check-copy b { font-size: var(--fs-body); font-weight: 600; }
.sp-check-copy p { margin: 3px 0 0; font-size: var(--fs-meta); color: var(--ink-2); line-height: 1.55; }

.sp-results { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.sp-result {
  display: flex;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-ctl);
  background: var(--surface);
}
.sp-result[data-state="fail"] { border-color: color-mix(in srgb, var(--bad) 38%, var(--line)); background: var(--bad-soft); }
.sp-result[data-state="idle"] { background: transparent; }

.sp-ic {
  width: 18px;
  height: 18px;
  margin-top: 1px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--ok);
  color: var(--ic-ink);
  font-size: 12px;
  line-height: 1;
}
.sp-result[data-state="fail"] .sp-ic { background: var(--bad); }
.sp-result[data-state="idle"] .sp-ic { background: var(--ink-3); }
.sp-result[data-state="run"] .sp-ic { background: var(--accent); }

.sp-result-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.sp-result-line { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.sp-result-line b { font-size: var(--fs-body); font-weight: 600; }
.sp-result-line span { font-size: var(--fs-body); color: var(--ink); }
.sp-result-line em {
  font-style: normal;
  font-size: var(--fs-meta);
  color: var(--ink-3);
}
.sp-result[data-state="fail"] .sp-result-line em,
.sp-result[data-state="fail"] .sp-result-line i { color: var(--ink-2); }

.sp-result-line i {
  margin-left: auto;
  font-style: normal;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
}
.sp-hint { margin: 0; font-size: var(--fs-meta); color: var(--ink-2); line-height: 1.55; }
.sp-save-failure {
  margin: 0;
  padding: 8px var(--pad-card);
  border-bottom: 1px solid var(--line);
  background: var(--bad-soft);
  color: var(--bad);
}
.sp-result-actions { display: flex; gap: 8px; flex-wrap: wrap; }

/* 用一句提示替换整块结果（空态 / 加载） */
.sp-empty {
  margin: 0;
  padding: 10px 12px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius-ctl);
  font-size: var(--fs-meta);
  color: var(--ink-2);
  line-height: 1.55;
}

/* ---------- 折叠、链接 ---------- */
.sp-more { border-top: 1px solid var(--line); }
.sp-more summary {
  height: 36px;
  padding: 0 var(--pad-card);
  display: flex;
  align-items: center;
  gap: 6px;
  list-style: none;
  cursor: pointer;
  font-size: var(--fs-meta);
  color: var(--ink-2);
}
.sp-more summary::-webkit-details-marker { display: none; }
.sp-more summary::before {
  content: "▸";
  font-size: 10px;
  color: var(--ink-3);
  transition: transform var(--dur) var(--ease);
}
.sp-more[open] summary::before { transform: rotate(90deg); }
.sp-more-body { padding: 0 var(--pad-card) 12px; display: grid; gap: 8px; }

.sp-link {
  margin: 0;
  padding: 0 var(--pad-card) 12px;
  font-size: var(--fs-meta);
  color: var(--ink-2);
}
.sp-link a { color: var(--accent); text-decoration: none; }
.sp-link a:hover { text-decoration: underline; }

.sp-foot {
  margin: 0;
  padding: 0 var(--pad-card) 4px;
  font-size: var(--fs-meta);
  color: var(--ink-3);
  line-height: 1.55;
}

/* =========================================================
   B · 温暖亲和：更大的圆角与留白、段选做胶囊、自检块整块浅陶土底
   ========================================================= */
[data-dir="b"] .sp-head { padding: 18px var(--pad-card); }
[data-dir="b"] .sp-title { font-size: 18px; }
[data-dir="b"] .sp-status {
  height: 26px;
  padding: 0 10px;
  background: var(--surface-2);
  color: var(--ink-2);
}
[data-dir="b"] .sp-status[data-state="dirty"] { color: var(--warn); }
[data-dir="b"] .sp-status[data-state="partial"],[data-dir="b"] .sp-status[data-state="fail"] { background: var(--bad-soft); color: var(--bad); }
[data-dir="b"] .sp-status[data-state="ok"] { background: var(--surface); color: var(--ok); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ok) 34%, transparent); }
[data-dir="b"] .sp-btn { height: 34px; padding: 0 14px; }
[data-dir="b"] .sp-btn.sm { height: 28px; }
[data-dir="b"] .sp-btn.primary { box-shadow: 0 6px 14px -8px color-mix(in srgb, var(--accent) 70%, transparent); }
[data-dir="b"] .sp-tabs { gap: 2px; padding: 8px var(--pad-card) 8px; border-bottom: 0; }
[data-dir="b"] .sp-tab {
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  color: var(--ink-2);
}
[data-dir="b"] .sp-tab[aria-selected="true"] {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
  border-bottom-color: transparent;
}
[data-dir="b"] .sp-card-head { height: 48px; border-bottom: 0; }
[data-dir="b"] .sp-card-head h3 { font-size: 14px; }
[data-dir="b"] .sp-check { border-radius: 12px; margin: 0 var(--pad-card) var(--pad-card); border-top: 0; }
[data-dir="b"] .sp-result { border: 0; border-radius: 10px; }
[data-dir="b"] .sp-result[data-state="fail"] { background: var(--bad-soft); }
[data-dir="b"] .sp-seg { border-radius: 999px; padding: 3px; }
[data-dir="b"] .sp-seg button { border-radius: 999px; height: 24px; }
[data-dir="b"] .sp-seg button[aria-pressed="true"] { box-shadow: 0 2px 6px -3px rgba(96, 66, 40, .4); }
[data-dir="b"] .sp-input { height: 34px; background: var(--surface-2); border-color: transparent; }
[data-dir="b"] .sp-input:focus { background: var(--surface); }

/* =========================================================
   C · 极简高对比：没有卡片，用硬分隔线切段；徽章变方角标签
   ========================================================= */
[data-dir="c"] .sp { border-width: 1px; border-color: var(--line-strong); box-shadow: none; }
[data-dir="c"] .sp-head { padding: 18px var(--pad-card); border-bottom: 2px solid var(--line-strong); }
[data-dir="c"] .sp-title { font-size: 19px; font-weight: 700; letter-spacing: -.02em; }
[data-dir="c"] .sp-status {
  height: 21px;
  padding: 0 7px;
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 2px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .02em;
}
[data-dir="c"] .sp-status::before { display: none; }
[data-dir="c"] .sp-btn { height: 30px; border-radius: 2px; }
[data-dir="c"] .sp-btn.primary { background: var(--accent); color: var(--accent-ink); }
[data-dir="c"] .sp-tabs { gap: 0; padding: 0 var(--pad-card); border-bottom: 1px solid var(--line); }
[data-dir="c"] .sp-tab {
  height: 40px;
  padding: 0 14px 0 0;
  margin-right: 20px;
  border-bottom: 2px solid transparent;
  font-size: 13px;
}
[data-dir="c"] .sp-tab[aria-selected="true"] { border-bottom-color: var(--line-strong); }
[data-dir="c"] .sp-body { gap: 0; padding: 0 var(--pad-card) 20px; background: var(--bg-panel); }
[data-dir="c"] .sp-card {
  background: transparent;
  border: 0;
  border-top: 1px solid var(--line-strong);
  border-radius: 0;
  box-shadow: none;
  overflow: visible;
}
[data-dir="c"] .sp-card:first-child { border-top: 0; }
[data-dir="c"] .sp-card-head { height: 42px; padding: 0; border-bottom: 0; }
[data-dir="c"] .sp-card-head h3 { font-size: 12px; font-weight: 700; letter-spacing: .08em; color: var(--ink-2); }
[data-dir="c"] .sp-card-note { font-size: 12px; letter-spacing: .02em; }
[data-dir="c"] .sp-row { padding: 8px 0; border-top: 1px solid var(--line); }
[data-dir="c"] .sp-row:first-of-type { border-top: 0; }
[data-dir="c"] .sp-key { width: 96px; font-weight: 500; }
[data-dir="c"] .sp-check { padding: 14px 0 4px; border-top: 1px solid var(--line); background: transparent; }
[data-dir="c"] .sp-check-copy b { font-size: 12px; font-weight: 700; letter-spacing: .04em; }
[data-dir="c"] .sp-result { border: 0; border-top: 1px solid var(--line); border-radius: 0; padding: 10px 0; background: transparent; }
[data-dir="c"] .sp-result[data-state="fail"] { background: transparent; }
[data-dir="c"] .sp-result[data-state="fail"] .sp-result-line span { color: var(--bad); }
[data-dir="c"] .sp-ic { border-radius: 2px; width: 18px; height: 18px; font-size: 12px; }
[data-dir="c"] .sp-tag { border-radius: 2px; border: 1px solid currentColor; height: 19px; padding: 0 6px; font-size: 12px; }
[data-dir="c"] .sp-tag::before { display: none; }
[data-dir="c"] .sp-seg { background: transparent; border: 1px solid var(--line-strong); border-radius: 2px; padding: 0; gap: 0; }
[data-dir="c"] .sp-seg button { border-radius: 0; height: 26px; }
[data-dir="c"] .sp-seg button + button { border-left: 1px solid var(--line-strong); }
[data-dir="c"] .sp-seg button[aria-pressed="true"] { background: var(--accent); color: var(--accent-ink); box-shadow: none; }
[data-dir="c"] .sp-input { border-radius: 2px; }
[data-dir="c"] .sp-more summary { border-top: 1px solid var(--line); font-size: 12px; }
[data-dir="c"] .sp-link { font-size: 12px; padding-top: 4px; }

/* =========================================================
   错误卡（R3）：300px 浮窗里的一整块，中文环节名 + 原因 + 重试
   ========================================================= */
.err {
  box-sizing: border-box;
  width: 300px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 14px 32px -12px rgba(15, 17, 21, .28);
  font-family: var(--font);
  color: var(--ink);
  overflow: hidden;
}
.err-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 0; }
.err-ic {
  width: 18px;
  height: 18px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--bad);
  color: var(--ic-ink);
  font-size: 12px;
  line-height: 1;
}
.err-title { font-size: 13px; font-weight: 600; color: var(--bad); }
.err-meta {
  margin-left: auto;
  font-size: 12px;
  color: var(--ink-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.err-body { padding: 8px 12px 12px; display: flex; flex-direction: column; gap: 8px; }
.err-reason { margin: 0; font-size: 12px; color: var(--ink-2); line-height: 1.5; }
.err-reason b { font-weight: 600; color: var(--ink); }
.err-next { margin: 0; font-size: 13px; line-height: 1.55; color: var(--ink); }
.err-actions { display: flex; gap: 6px; flex-wrap: wrap; }

/* 收起态：一行，宽度 ≥ 200px，状态文字可见 ≥ 120px */
.err-collapsed {
  box-sizing: border-box;
  width: 300px;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 10px 24px -14px rgba(15, 17, 21, .3);
  font-family: var(--font);
}
.err-collapsed .err-title { font-size: 13px; }
.err-collapsed .err-sum {
  flex: 1;
  min-width: 120px;
  font-size: 12px;
  color: var(--ink-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ---------- 新节奏提示卡（D-10） ---------- */
.sp-prompt {
  border-left: 3px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 5%, var(--surface));
}
.sp-prompt-main { display: flex; gap: 12px; padding: 14px var(--pad-card) 4px; }
.sp-prompt-mark {
  flex: none; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%;
  background: var(--accent);
}
.sp-prompt b { display: block; font-size: var(--fs-body); font-weight: 600; color: var(--ink); line-height: 1.5; }
.sp-prompt p { margin: 4px 0 0; font-size: var(--fs-meta); line-height: 1.65; color: var(--ink-2); }
.sp-prompt p b { display: inline; font-weight: 600; color: var(--ink); }
.sp-prompt-actions {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  padding: 10px var(--pad-card) 14px 44px;
}
.sp-prompt-note { margin-left: auto; font-size: var(--fs-meta); color: var(--ink-3); }
`;

// src/ui/design/tokens.js
var TOKENS = `/* dsh-voice-global 0.10.0 · 设置页设计变量
   一套结构变量 + 三个方向的配色（A 克制专业 / B 温暖亲和 / C 极简高对比），
   深浅两套主题。页面用 <html data-dir="a" data-theme="light"> 选。

   命名只按角色，不按色相：方向之间只换这里的值，结构 CSS 一处不动。 */

.vg-set {
  /* —— 结构（三个方向共用，方向里再覆盖几项） —— */
  --font: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei", system-ui, sans-serif;
  --fs-title: 17px;
  --fs-h3: 13px;
  --fs-body: 13px;
  --fs-meta: 12px;
  --lh-body: 1.55;

  --radius-panel: 16px;
  --radius-card: 12px;
  --radius-ctl: 8px;

  --pad-card: 16px;
  --row-h: 44px;
  --gap-card: 12px;

  --shadow-card: 0 1px 2px rgba(15, 17, 21, .05), 0 10px 28px -18px rgba(15, 17, 21, .18);
  --border-card: 1px solid var(--line);

  --ic-ink: #ffffff;   /* 结果图标里的 ✓ ✕ 颜色：浅色主题用白，深色主题反过来 */

  --dur: 160ms;
  --ease: cubic-bezier(.2, .7, .3, 1);
}

/* =========================================================
   A · 克制专业 —— 和 DSH 自己的设置页一个调子：白卡、细线、单点蓝
   ========================================================= */
[data-dir="a"][data-theme="light"] {
  --bg-canvas: #f4f5f7;
  --bg-panel: #ffffff;
  --surface: #ffffff;
  --surface-2: #f7f8fa;
  --line: rgba(0, 0, 0, .10);
  --line-strong: rgba(0, 0, 0, .16);
  --ink: #17181a;
  --ink-2: #5b6068;
  --ink-3: #6b7178;
  --accent: #2f6fed;
  --accent-ink: #ffffff;
  --accent-soft: rgba(47, 111, 237, .08);
  --ok: #1f7a58;
  --warn: #a15c00;
  --bad: #c2363d;
  --bad-soft: rgba(194, 54, 61, .06);
  --focus: #2f6fed;
  --board-ink: #17181a;
  --board-muted: #63686f;
  --board-line: rgba(0, 0, 0, .10);
}
[data-dir="a"][data-theme="dark"] {
  --ic-ink: #14161a;
  --bg-canvas: #131416;
  --bg-panel: #1c1d20;
  --surface: #232427;
  --surface-2: #292a2e;
  --line: rgba(255, 255, 255, .10);
  --line-strong: rgba(255, 255, 255, .18);
  --ink: #f2f3f5;
  --ink-2: #a8adb5;
  --ink-3: #8f959d;
  --accent: #86a8ff;
  --accent-ink: #101828;
  --accent-soft: rgba(134, 168, 255, .12);
  --ok: #6fd2a6;
  --warn: #e0a94a;
  --bad: #ff8f93;
  --bad-soft: rgba(255, 143, 147, .10);
  --focus: #86a8ff;
  --board-ink: #f2f3f5;
  --board-muted: #9aa0a8;
  --board-line: rgba(255, 255, 255, .14);
}

/* =========================================================
   B · 温暖亲和 —— 暖砂底、大圆角、柔光阴影、陶土色只给主操作
   ========================================================= */
[data-dir="b"][data-theme="light"] {
  --radius-panel: 20px;
  --radius-card: 16px;
  --radius-ctl: 10px;
  --pad-card: 20px;
  --row-h: 48px;
  --gap-card: 16px;
  --shadow-card: 0 1px 2px rgba(96, 66, 40, .05), 0 18px 44px -28px rgba(96, 66, 40, .28);
  --border-card: 1px solid var(--line);

  --bg-canvas: #f7f0e6;
  --bg-panel: #fffaf4;
  --surface: #ffffff;
  --surface-2: #fbf1e6;
  --line: #ece0d1;
  --line-strong: #ddcbb6;
  --ink: #2b211b;
  --ink-2: #6d5f54;
  --ink-3: #75675c;   /* 对 #fbf1e6 是 4.89:1 */
  --accent: #9c4f29;   /* 对 #f8e6da 是 4.86:1 */
  --accent-ink: #ffffff;
  --accent-soft: #f8e6da;
  --ok: #46795b;
  --warn: #8a5a1c;
  --bad: #b2402d;
  --bad-soft: #fbe8e3;
  --focus: #a8572f;
  --board-ink: #2b211b;
  --board-muted: #6d5f54;
  --board-line: #e4d6c5;
}
[data-dir="b"][data-theme="dark"] {
  --ic-ink: #1f1813;
  --radius-panel: 20px;
  --radius-card: 16px;
  --radius-ctl: 10px;
  --pad-card: 20px;
  --row-h: 48px;
  --gap-card: 16px;
  --shadow-card: 0 2px 6px rgba(0, 0, 0, .35), 0 20px 48px -30px rgba(0, 0, 0, .8);
  --border-card: 1px solid var(--line);

  --bg-canvas: #17120e;
  --bg-panel: #211a15;
  --surface: #29211b;
  --surface-2: #322820;
  --line: rgba(255, 236, 214, .12);
  --line-strong: rgba(255, 236, 214, .20);
  --ink: #f7efe5;
  --ink-2: #bfae9d;
  --ink-3: #a89888;
  --accent: #e0956d;
  --accent-ink: #2b1a10;
  --accent-soft: rgba(224, 149, 109, .14);
  --ok: #8fc7a2;
  --warn: #e5b366;
  --bad: #f28e79;
  --bad-soft: rgba(242, 142, 121, .12);
  --focus: #e0956d;
  --board-ink: #f7efe5;
  --board-muted: #b4a496;
  --board-line: rgba(255, 236, 214, .16);
}

/* =========================================================
   C · 极简高对比 —— 白底黑字、4px 圆角、硬分隔线、没有阴影
   ========================================================= */
[data-dir="c"][data-theme="light"] {
  --radius-panel: 4px;
  --radius-card: 4px;
  --radius-ctl: 4px;
  --pad-card: 20px;
  --row-h: 40px;
  --gap-card: 0px;
  --shadow-card: none;
  --border-card: 0;

  --bg-canvas: #ffffff;
  --bg-panel: #ffffff;
  --surface: #ffffff;
  --surface-2: #f4f4f5;
  --line: rgba(0, 0, 0, .14);
  --line-strong: #0a0a0b;
  --ink: #0a0a0b;
  --ink-2: #52525b;
  --ink-3: #6e6e77;
  --accent: #0a0a0b;
  --accent-ink: #ffffff;
  --accent-soft: #efeff1;
  --ok: #0f7b4f;
  --warn: #8a5a00;
  --bad: #c81e1e;
  --bad-soft: #fdecec;
  --focus: #0a0a0b;
  --board-ink: #0a0a0b;
  --board-muted: #5b5b63;
  --board-line: rgba(0, 0, 0, .16);
}
[data-dir="c"][data-theme="dark"] {
  --ic-ink: #0a0a0b;
  --radius-panel: 4px;
  --radius-card: 4px;
  --radius-ctl: 4px;
  --pad-card: 20px;
  --row-h: 40px;
  --gap-card: 0px;
  --shadow-card: none;
  --border-card: 0;

  --bg-canvas: #0a0a0b;
  --bg-panel: #0f0f11;
  --surface: #141416;
  --surface-2: #1b1b1e;
  --line: rgba(255, 255, 255, .16);
  --line-strong: #fafafa;
  --ink: #fafafa;
  --ink-2: #a1a1aa;
  --ink-3: #8a8a93;
  --accent: #fafafa;
  --accent-ink: #0a0a0b;
  --accent-soft: #242427;
  --ok: #3dd68c;
  --warn: #f0b429;
  --bad: #ff6b6b;
  --bad-soft: #2a1213;
  --focus: #fafafa;
  --board-ink: #fafafa;
  --board-muted: #a1a1aa;
  --board-line: rgba(255, 255, 255, .18);
}
`;

// src/ui/styles.js
var STYLE_ID = "dsh-voice-global/ui";
var SETTINGS_CSS = `
/* D 稿设置页：分组卡片 + 行内控件，全部沿用 DSH 的卡片语言 */
[data-slot="main"] .vg-set, .vg-set {
  --vgs-line: var(--dsw-alias-border-subtle, rgba(0, 0, 0, .10));
  --vgs-soft: var(--dsw-alias-bg-subtle, rgba(127, 127, 127, .06));
  --vgs-ink: inherit;
  --vgs-muted: var(--dsw-alias-text-tertiary, #5f636b);
  --vgs-head-bg: var(--dsw-alias-bg-subtle, rgba(127, 127, 127, .06));
  --vgs-btn: var(--dsw-alias-text-primary, #111214);
  --vgs-btn-fg: var(--dsw-alias-bg-elevated, #fff);
  display: flex; flex-direction: column; gap: 14px; max-width: 640px; padding: 2px 0 24px;
  font: inherit; color: var(--vgs-ink); text-align: left;
}
.vg-set-head { display: flex; align-items: center; gap: 8px; }
.vg-set-title { margin: 0; font-size: 16px; font-weight: 500; }
.vg-set-badge {
  height: 22px; padding: 0 8px; display: inline-flex; align-items: center; gap: 5px;
  border-radius: 6px; background: var(--vgs-soft); font-size: 12px; color: var(--vgs-ink);
}
.vg-set-badge i { width: 6px; height: 6px; border-radius: 50%; background: #2f9e6f; }
.vg-set-badge[data-state="bad"] i { background: #c2363d; }
.vg-set-card {
  border: 1px solid var(--vgs-line); border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-bg-elevated, #fff); overflow: hidden;
}
.vg-set-card-head {
  height: 40px; padding: 0 14px; display: flex; align-items: center; gap: 8px;
  border-bottom: 1px solid var(--vgs-line); font-size: 13px; font-weight: 500;
}
.vg-set-card-head .sub { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--vgs-muted, #5f636b); }
.vg-set-row {
  min-height: 46px; padding: 8px 14px; display: flex; align-items: center; gap: 12px;
}
.vg-set-row + .vg-set-row { border-top: 1px solid var(--vgs-line); }
.vg-set-key { width: 132px; flex: none; font-size: 13px; }
.vg-set-key small { display: block; margin-top: 2px; font-size: 12px; color: var(--vgs-muted, #5f636b); }
.vg-set-ctl { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.vg-set-val { margin-left: auto; font-size: 12px; color: var(--vgs-muted, #5f636b); font-variant-numeric: tabular-nums; white-space: nowrap; }
.vg-set-seg { height: 28px; padding: 2px; display: inline-flex; gap: 2px; border-radius: 8px; background: var(--vgs-soft); }
.vg-set-seg button {
  height: 24px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent;
  font: inherit; font-size: 12px; color: var(--vgs-muted); cursor: pointer; white-space: nowrap;
}
.vg-set-seg button[aria-pressed="true"] { background: var(--dsw-alias-bg-elevated, #fff); color: var(--vgs-ink); font-weight: 500; box-shadow: 0 1px 2px rgba(0, 0, 0, .1); }
.vg-set-input, .vg-set-select {
  height: 30px; padding: 0 10px; box-sizing: border-box; border-radius: 8px; font: inherit; font-size: 13px;
  border: 1px solid var(--vgs-line); background: var(--dsw-alias-bg-elevated, #fff); color: var(--vgs-ink);
}
.vg-set-input { flex: 1; min-width: 0; }
.vg-set-input.num { flex: 0 0 96px; font-variant-numeric: tabular-nums; }
.vg-set-select { flex: 1; min-width: 0; }
.vg-set-range { flex: 1; min-width: 0; accent-color: var(--vgs-btn); height: 18px; }
.vg-set-check { width: 16px; height: 16px; accent-color: var(--vgs-btn); cursor: pointer; }
.vg-set-switch {
  position: relative; width: 30px; height: 18px; flex: none; border-radius: 999px; border: 0;
  background: var(--vgs-line); cursor: pointer; padding: 0;
}
.vg-set-switch::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .24); transition: left .15s ease;
}
.vg-set-switch[aria-checked="true"] { background: var(--vgs-btn); }
.vg-set-switch[aria-checked="true"]::after { left: 14px; background: var(--vgs-btn-fg); }
.vg-set-creds { display: grid; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--vgs-line); background: var(--vgs-soft); }
.vg-set-creds .vg-set-input { flex: none; width: 100%; }
.vg-set-creds .vg-set-key { width: auto; display: block; margin: 2px 0 0; }
.vg-set-note { margin: 0; padding: 0 14px 12px; font-size: 12px; line-height: 1.5; color: var(--vgs-muted); }
.vg-set-actions { display: flex; align-items: center; gap: 8px; }
.vg-set-btn {
  height: 30px; padding: 0 14px; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer;
  border: 1px solid var(--vgs-line); background: var(--dsw-alias-bg-elevated, #fff); color: var(--vgs-ink);
}
.vg-set-btn.primary { border-color: transparent; background: var(--vgs-btn); color: var(--vgs-btn-fg); font-weight: 500; }
.vg-set-btn:disabled { opacity: .55; cursor: default; }
.vg-set-error { padding: 8px 14px; font-size: 12px; color: #c2363d; }
.vg-set-details { border-top: 1px solid var(--vgs-line); }
.vg-set-details summary {
  height: 40px; padding: 0 14px; display: flex; align-items: center; cursor: pointer;
  font-size: 13px; font-weight: 500; list-style: none;
}
.vg-set-details summary::-webkit-details-marker { display: none; }
.vg-set-details summary::after { content: "⌄"; margin-left: auto; opacity: .5; }
.vg-set-details[open] summary::after { content: "⌃"; }

/* D-10 定稿：只把断句静音、第一句开口字符两行还原为子标签 + 单位 + 范围。 */
.vg-set-row.pacing-row { padding: 8px 16px; gap: 12px; }
.vg-set-row.pacing-row .vg-set-key { width: 104px; flex: none; color: #17181a; }
.vg-set-row.pacing-row .vg-set-key small { margin-top: 2px; font-size: 12px; line-height: 1.45; color: #6b7178; }
.vg-set-row.pacing-row .vg-set-ctl { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.vg-set-row.pacing-row .vg-set-input.num {
  flex: 0 0 92px; width: 92px; padding: 0 10px;
  border-color: color-mix(in srgb, var(--vgs-btn, #111214) 16%, transparent);
  color: #17181a; text-align: right; font-variant-numeric: tabular-nums;
}
.vg-set-row.pacing-row .vg-set-unit { flex: none; font-size: 12px; color: #6b7178; font-variant-numeric: tabular-nums; }
.vg-set-row.pacing-row .vg-set-val { margin-left: auto; flex: 0 0 auto; text-align: right; font-size: 12px; color: #5b6068; }
`;
var VOICE_PREVIEW_CSS = `
.vt-shell { container-type: inline-size; }
.vt-card .icon { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.vt-card .sp-card-note { white-space: nowrap; }
.vt-body { gap: 10px; }
.vt-head { align-items: flex-start; gap: 12px; }
.vt-head .sp-check-copy p { margin-top: 0; }
.vt-btn { flex: none; min-width: 88px; height: 30px; padding: 0 14px; font-size: var(--fs-body); }
.vt-status {
  display: flex; align-items: flex-start; gap: 8px; padding: 9px 10px;
  border: 1px solid var(--line); border-radius: var(--radius-ctl); background: var(--surface);
  font-size: var(--fs-body); line-height: 1.5; color: var(--ink-2);
}
.vt-ic { flex: none; width: 18px; height: 18px; display: grid; place-items: center; margin-top: 1px; color: var(--ink-3); }
.vt-ic .icon { width: 16px; height: 16px; }
.vt-main { min-width: 0; }
.vt-text { display: block; }
.vt-sub { margin: 2px 0 0; font-size: var(--fs-meta); line-height: 1.55; color: var(--ink-2); }
.vt-sub-more { display: none; }
.vt-status[data-kind="idle"] .vt-text { color: var(--ink-2); }
.vt-status[data-kind="preparing"] .vt-text,
.vt-status[data-kind="playing"] .vt-text,
.vt-status[data-kind="done"] .vt-text,
.vt-status[data-kind="fail"] .vt-text,
.vt-status[data-kind="unconfigured"] .vt-text,
.vt-status[data-kind="call"] .vt-text { color: var(--ink); }
.vt-status[data-kind="done"] { border-color: color-mix(in srgb, var(--ok) 30%, var(--line)); background: color-mix(in srgb, var(--ok) 6%, var(--surface)); }
.vt-status[data-kind="done"] .vt-ic { color: var(--ok); }
.vt-status[data-kind="fail"] { border-color: color-mix(in srgb, var(--bad) 34%, var(--line)); background: var(--bad-soft); }
.vt-status[data-kind="fail"] .vt-ic { color: var(--bad); }
.vt-status[data-kind="preparing"] .vt-ic,
.vt-status[data-kind="playing"] .vt-ic { color: var(--accent); }
.vt-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--ink-3); display: block; }
.vt-spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--line-strong); border-top-color: var(--accent); animation: vt-rot .9s linear infinite; }
@keyframes vt-rot { to { transform: rotate(360deg); } }
.vt-bars { display: inline-flex; align-items: center; gap: 2px; height: 14px; }
.vt-bars i { width: 2px; height: 6px; border-radius: 1px; background: var(--accent); animation: vt-bar .9s ease-in-out infinite; }
.vt-bars i:nth-child(2) { animation-delay: .15s; }
.vt-bars i:nth-child(3) { animation-delay: .3s; }
@keyframes vt-bar { 0%, 100% { transform: scaleY(.55); } 50% { transform: scaleY(1.6); } }
@media (prefers-reduced-motion: reduce) { .vt-spin, .vt-bars i { animation: none; } }
.vt-notice {
  display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--warn) 32%, var(--line)); border-radius: var(--radius-ctl);
  background: color-mix(in srgb, var(--warn) 8%, var(--surface));
  font-size: var(--fs-meta); line-height: 1.55; color: var(--ink);
}
.vt-notice .icon { width: 15px; height: 15px; margin-top: 2px; color: var(--warn); }
.vt-notice p { margin: 0; }
@container (max-width: 400px) {
  .vt-card .sp-card-head { height: auto; min-height: 44px; padding: 8px var(--pad-card); flex-wrap: wrap; row-gap: 2px; }
  .vt-card .sp-card-note { white-space: normal; text-align: right; }
  .vt-card .sp-check { padding: 14px; }
  .vt-card .vt-head { flex-wrap: wrap; gap: 10px; }
  .vt-card .vt-btn { width: 100%; height: 34px; }
  .vt-card .vt-status { padding: 8px 10px; }
  .vt-card .vt-sub-more { display: inline; }
}
`;
var SIDEBAR_CSS = `
  .vg-side-shell { display: grid; gap: 4px; width: 100%; min-width: 0; }
  .vg-side-row { display: flex; width: 100%; min-width: 0; }
  .vg-side-entry {
    display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; height: 32px;
    padding: 0 9px; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent;
    color: var(--dsw-alias-label-secondary, #6a6a72); font: inherit; font-size: 13px; line-height: 1;
    cursor: pointer; text-align: left; transition: background .12s ease, color .12s ease;
  }
  .vg-side-entry:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); color: var(--dsw-alias-label-primary, #1d1d20); }
  .vg-side-entry:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
  .vg-side-entry svg { flex: none; width: 16px; height: 16px; }
  .vg-side-entry .vg-side-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .vg-side-entry .vg-side-time { flex: none; font-size: 11px; font-variant-numeric: tabular-nums; letter-spacing: .02em; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
  .vg-side-entry.rail { width: 36px; height: 36px; padding: 0; justify-content: center; }
  .vg-side-entry.live { color: var(--dsw-alias-brand-primary, #2f6fed); }
  .vg-side-entry.live .vg-side-time { color: var(--dsw-alias-brand-primary, #2f6fed); }
  .vg-side-dot { width: 6px; height: 6px; border-radius: 3px; background: currentColor; box-shadow: 0 0 0 4px rgba(47,111,237,.12); flex: none; }
`;
var CALL_CSS = `
/* DSH 原生通话条：浅色卡片语言，两档尺寸（compact 一条 / full 带对话），跟随宿主深浅色 */
.vg-call-layer {
  position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
  font-family: inherit; line-height: 1.5; text-align: left;
}
.vg-call, .vg-pill, .vg-fallback {
  box-sizing: border-box; margin: 0; padding: 0; font-family: inherit; line-height: 1.5; text-align: left;
}
.vg-call {
  --vg-bg: rgba(255, 255, 255, .97);
  --vg-solid: #ffffff;
  --vg-text: #1d1d20;
  --vg-muted: #5f636b;
  --vg-faint: #8a8f98;
  --vg-line: rgba(0, 0, 0, .10);
  --vg-hover: rgba(0, 0, 0, .05);
  --vg-blue: var(--dsw-alias-brand-primary, #2f6fed);
  --vg-green: #1f7a58;
  --vg-amber: #a15c00;
  --vg-red: #c2363d;
  --vg-btn: #111214;
  --vg-btn-fg: #ffffff;
  --vg-r-card: 12px;
  --vg-r-ctl: 8px;
  --vg-r-icon: 6px;
  --vg-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 14px 32px -10px rgba(15, 17, 21, .20);
  --vg-shadow-menu: 0 1px 2px rgba(15, 17, 21, .06), 0 12px 28px -8px rgba(15, 17, 21, .22);
  --vg-bar-h: 44px;
  --vg-ctl-h: 32px;
  --vg-icon-btn: 28px;
  --vg-hang: 30px;
  --vg-fs-status: 13px;
  --vg-fs-text: 13px;
  --vg-fs-meta: 12px;
  --vg-lh: 1.55;
  --vg-font: "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Microsoft YaHei", system-ui, sans-serif;
  position: absolute; box-sizing: border-box; width: 300px; pointer-events: auto;
  border: 1px solid var(--vg-line); border-radius: var(--vg-r-card); overflow: hidden;
  display: flex; flex-direction: column;
  color: var(--vg-text); background: var(--vg-bg);
  box-shadow: var(--vg-shadow);
  font-family: var(--vg-font); font-size: var(--vg-fs-status); line-height: var(--vg-lh);
  animation: vgIn .18s ease-out;
}
.vg-call[data-skin="night"] {
  --vg-blue: var(--dsw-alias-brand-primary-dark, #86a8ff);
  --vg-bg: rgba(33, 33, 36, .97);
  --vg-solid: #232326;
  --vg-text: #f5f5f6;
  --vg-muted: #a8adb5;
  --vg-faint: #8e939c;
  --vg-line: rgba(255, 255, 255, .13);
  --vg-hover: rgba(255, 255, 255, .07);
  --vg-blue: var(--dsw-alias-brand-primary, #86a8ff);
  --vg-green: #6fd2a6;
  --vg-amber: #e0a94a;
  --vg-red: #ff8f93;
  --vg-btn: #f5f5f6;
  --vg-btn-fg: #1d1d20;
  box-shadow: 0 1px 2px rgba(0, 0, 0, .4), 0 16px 32px -8px rgba(0, 0, 0, .55);
}
@keyframes vgIn { from { opacity: 0; transform: translateY(6px) scale(.99); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .vg-call { animation: none; } }
.vg-call[hidden], .vg-pill[hidden] { display: none; }

/* 顶部一条：状态点、状态、计时、展开 / 更多 / 挂断，整条可拖动 */
.vg-bar { flex: none; display: flex; align-items: center; gap: 6px; height: var(--vg-bar-h); padding: 0 6px 0 12px; box-sizing: border-box; cursor: grab; touch-action: none; user-select: none; }
.vg-bar:active { cursor: grabbing; }
.vg-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--vg-blue); flex: none; }
.vg-call[data-mode="recording"] .vg-dot { background: var(--vg-green); }
.vg-call[data-mode="speaking"] .vg-dot { background: var(--vg-green); }
.vg-call[data-mode="thinking"] .vg-dot { background: var(--vg-amber); }
.vg-call[data-mode="error"] .vg-dot { background: var(--vg-red); }
.vg-status { flex: 1 1 auto; min-width: 0; font-size: var(--vg-fs-status); font-weight: 500; color: var(--vg-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.vg-call[data-mode="error"] .vg-status { color: var(--vg-red); }
/* panel typography: design panel is 13px/1.55; the wrapper inherited 16 */
.vg-set.sp, .vg-set.sp .sp-card, .vg-set.sp .sp-row { font-size: 13px; line-height: 1.55; }
.vg-set .sp-row .sp-val { text-align: left; }
/* the design panel owns its own spacing; the old card wrapper must not add any.
   Keep .sp's own 1px border / surface / shadow: removing them widened the
   inner body by 2px and changed the prompt copy's line breaks. */
.vg-set.sp { gap: 0; padding: 0; max-width: none; }
/* design parity: segment height, 40px result bars, three aligned fact columns */
.vg-set .sp-seg button { height: 26px; min-height: 26px; padding: 0 12px; }
.vg-set .sp-result { min-height: 40px; }
.vg-set .sp-row { align-items: center; }
.vg-set .sp-row .sp-key { flex: 0 0 104px; }
.vg-set .sp-row .sp-ctl { flex: 0 0 auto; }
.vg-set .sp-row .sp-val { flex: 1 1 auto; text-align: right; }
/* control hit-area floor (design values, enforced after panel.css) */
.vg-set .sp-input { height: 30px; min-height: 30px; }
.vg-set .sp-seg button { min-height: 26px; }
.vg-set .sp-btn, .vg-set .sp-tab { min-height: 24px; }
/* R3: an error still wraps in full and is never cut by the single-line bar. */
.vg-call[data-mode="error"] .vg-bar { flex-wrap: wrap; height: auto; min-height: var(--vg-bar-h); padding-bottom: 4px; row-gap: 2px; }
.vg-call[data-mode="error"] .vg-status {
  flex: 1 1 100%; order: 9; min-width: 120px;
  max-width: none; white-space: normal; text-overflow: clip;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden;
}
.vg-error-card { margin: 0 10px 10px; padding: 9px 10px; border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--vg-red) 30%, var(--vg-line));
  background: color-mix(in srgb, var(--vg-red) 7%, transparent); }
.vg-error-card[hidden] { display: none; }
.vg-error-head { font-size: 12px; font-weight: 600; color: var(--vg-red); }
.vg-error-text { margin-top: 4px; font-size: 12px; line-height: 1.55; color: var(--vg-text);
  white-space: pre-wrap; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.vg-error-card[data-expanded="true"] .vg-error-text { display: block; -webkit-line-clamp: unset; overflow: visible; }
.vg-error-more { margin-top: 2px; padding: 0; border: 0; background: transparent; color: var(--vg-blue); font: inherit; font-size: 11px; cursor: pointer; }
.vg-error-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.vg-error-btn { height: 26px; padding: 0 10px; border-radius: 7px; font: inherit; font-size: 12px; cursor: pointer;
  border: 1px solid var(--vg-line); background: var(--vg-solid); color: var(--vg-text); }
.vg-error-btn.primary { border-color: transparent; background: var(--vg-btn); color: var(--vg-btn-fg); font-weight: 500; }
.vg-error-btn:disabled { opacity: .55; cursor: default; }
.vg-error-hint { margin-top: 6px; font-size: 11px; line-height: 1.5; color: var(--vg-muted); }
.vg-error-hint[hidden] { display: none; }
.vg-time { flex: none; font-size: var(--vg-fs-meta); color: var(--vg-muted); font-variant-numeric: tabular-nums; letter-spacing: .01em; }
.vg-ibtn {
  width: var(--vg-icon-btn); height: var(--vg-icon-btn); flex: none; padding: 0; border: 0; border-radius: var(--vg-r-icon);
  display: grid; place-items: center; background: transparent; color: var(--vg-muted);
  cursor: pointer; transition: background .12s ease, color .12s ease;
}
.vg-ibtn:hover { background: var(--vg-hover); color: var(--vg-text); }
.vg-ibtn:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-ibtn svg { width: 15px; height: 15px; display: block; }
.vg-ibtn.hang { width: var(--vg-hang); height: var(--vg-hang); color: var(--vg-red); }
.vg-ibtn.hang svg { width: 16px; height: 16px; }
.vg-ibtn.hang:hover { background: color-mix(in srgb, var(--vg-red) 10%, transparent); }

/* ⋯ 菜单：置顶与收起成胶囊保留原有行为，但不再占用状态条按钮位 */
.vg-menu {
  position: absolute; right: 8px; top: 46px; z-index: 2;
  width: 168px; padding: 4px; border: 1px solid var(--vg-line); border-radius: 10px;
  background: var(--vg-solid); box-shadow: var(--vg-shadow-menu);
  display: grid; gap: 2px;
}
.vg-menu[hidden] { display: none; }
.vg-menu button {
  height: 30px; padding: 0 8px; display: flex; align-items: center; gap: 8px;
  border: 0; border-radius: 6px; background: transparent;
  font: inherit; font-size: 13px; color: var(--vg-text); text-align: left; cursor: pointer;
}
.vg-menu button:hover { background: var(--vg-hover); }
.vg-menu button[hidden] { display: none; }
.vg-menu button svg { width: 15px; height: 15px; color: var(--vg-muted); flex: none; }

/* 对话：只在 full 档出现，默认展示最近两句 */
.vg-scene { flex: 0 1 auto; min-height: 0; max-height: 200px; overflow: auto; padding: 10px 12px 12px; display: grid; align-content: start; gap: 6px; border-top: 1px solid var(--vg-line); scrollbar-width: thin; }
.vg-row { display: none; grid-template-columns: 22px 1fr; gap: 8px; }
.vg-row.has-text { display: grid; }
.vg-who { font-size: var(--vg-fs-meta); line-height: 1.55; color: var(--vg-muted); font-weight: 500; }
.vg-row.ai .vg-who { color: var(--vg-text); font-weight: 600; }
.vg-text { font-size: var(--vg-fs-text); line-height: 1.55; color: var(--vg-text); word-break: break-word; white-space: pre-wrap; min-width: 0; }
/* Filler label next to the AI row (D-4): the placeholder must read as "not the answer". */
.vg-row.ai .vg-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 0; min-width: 0; }
.vg-tag {
  display: inline-flex; align-items: center; height: 20px; padding: 0 7px;
  border-radius: 999px; background: #fbf0df; color: #7a4a00;
  font-size: 12px; line-height: 1; white-space: nowrap; margin-left: 4px;
}
.vg-tag[hidden] { display: none; }
.vg-call[data-size="compact"] .vg-scene { display: none; }
.vg-call[data-size="compact"] .vg-controls { display: none; }

/* 底部一格：麦克风 / 音量 / 挂断 */
.vg-controls { flex: none; display: flex; align-items: center; gap: 6px; padding: 0 8px 10px; }
.vg-controls.sep { border-top: 1px solid var(--vg-line); padding-top: 10px; }
.vg-action {
  height: var(--vg-ctl-h); flex: 1 1 0; min-width: 0; padding: 0 8px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--vg-line); border-radius: var(--vg-r-ctl); background: var(--vg-solid);
  font: inherit; font-size: var(--vg-fs-meta); color: var(--vg-text); cursor: pointer; white-space: nowrap;
  transition: background .12s ease, border-color .12s ease;
}
.vg-action:hover { background: var(--vg-hover); }
.vg-action:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-action svg { width: 14px; height: 14px; flex: none; }
.vg-action.on { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 40%, var(--vg-line)); }
.vg-action.auto { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 40%, var(--vg-line)); background: color-mix(in srgb, var(--vg-amber) 9%, transparent); }
.vg-action.hang { color: var(--vg-red); border-color: color-mix(in srgb, var(--vg-red) 35%, var(--vg-line)); }
.vg-action.hang:hover { background: color-mix(in srgb, var(--vg-red) 8%, transparent); }

/* 收起后的胶囊：和通话条同一套语言，只是更小 */
.vg-pill {
  --vg-text: #1d1d20;
  --vg-muted: #5f636b;
  --vg-line: rgba(0, 0, 0, .10);
  --vg-bg: rgba(255, 255, 255, .97);
  --vg-blue: var(--dsw-alias-brand-primary, #2f6fed);
  --vg-red: #c2363d;
  position: absolute; box-sizing: border-box; height: 38px; padding: 0 5px 0 11px;
  border-radius: 999px; pointer-events: auto; display: flex; align-items: center; gap: 6px;
  color: var(--vg-text); background: var(--vg-bg); border: 1px solid var(--vg-line);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 12px 26px -10px rgba(15, 17, 21, .22);
  -webkit-backdrop-filter: blur(20px) saturate(180%); backdrop-filter: blur(20px) saturate(180%);
  font-family: inherit; font-size: 12px; cursor: pointer; animation: vgIn .18s ease-out;
}
.vg-pill[data-skin="night"] {
  --vg-text: #f5f5f6;
  --vg-muted: #a8adb5;
  --vg-line: rgba(255, 255, 255, .13);
  --vg-bg: rgba(33, 33, 36, .97);
  --vg-red: #ff8f93;
  background: var(--vg-bg); color: var(--vg-text); border-color: var(--vg-line);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .4), 0 14px 28px -8px rgba(0, 0, 0, .5);
}
.vg-pill:focus-visible { outline: 2px solid var(--vg-blue, #2f6fed); outline-offset: 2px; }
.vg-pill .vg-dot { background: var(--vg-blue); }
.vg-pill.is-error .vg-dot { background: var(--vg-red); }
.vg-pill-time { font-size: 12px; color: inherit; opacity: .82; font-variant-numeric: tabular-nums; }
.vg-pill-name { font-size: 12px; color: inherit; opacity: .55; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 76px; }
.vg-pill-hang {
  width: 28px; height: 28px; margin-left: 2px; flex: none; border: 0; border-radius: 50%;
  display: grid; place-items: center; cursor: pointer;
  background: color-mix(in srgb, var(--vg-red) 12%, transparent); color: var(--vg-red);
}
.vg-pill-hang:hover { background: color-mix(in srgb, var(--vg-red) 20%, transparent); }
.vg-pill-hang svg { width: 15px; height: 15px; display: block; }

/* 侧栏入口占不到时兜底 */
.vg-fallback { position: absolute; right: 24px; bottom: 24px; pointer-events: auto; display: flex; align-items: center; gap: 8px;
  height: 32px; padding: 0 12px; border: 1px solid rgba(0, 0, 0, .12); border-radius: 8px; background: #fff; color: #1d1d20; font: inherit;
  font-size: 13px; cursor: pointer; box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 10px 24px -12px rgba(15, 17, 21, .2); }
.vg-fallback:hover { background: rgba(0, 0, 0, .04); }
.vg-fallback[hidden] { display: none; }
.vg-fallback svg { width: 16px; height: 16px; }
`;
var COMPOSER_CSS = `
/* 空闲：输入框尾部的电话按钮，28px，和模型名一带的控件同档 */
.vg-entry { display: inline-flex; align-items: center; gap: 6px; min-width: 0; flex: none; }
.vg-entry-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 28px; min-width: 28px; padding: 0 6px; box-sizing: border-box;
  border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent;
  color: var(--dsw-alias-label-secondary, #6a6a72);
  font: inherit; font-size: 13px; line-height: 20px; font-variant-numeric: tabular-nums;
  cursor: pointer; transition: background .12s ease, color .12s ease;
}
.vg-entry-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.12)); color: var(--dsw-alias-label-primary, #1d1d20); }
.vg-entry-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #2f6fed); outline-offset: 1px; }
.vg-entry-btn:disabled { opacity: .5; cursor: default; }
.vg-entry-ico { display: grid; place-items: center; flex: none; }
.vg-entry-ico svg { width: 18px; height: 18px; display: block; }
@keyframes vg-entry-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
@media (prefers-reduced-motion: reduce) { .vg-entry[data-phase="starting"] .vg-entry-ico { animation: none; } }

/* 通话中：宿主把这一行让给通话面板。宿主的 trailing 是 flex:0 0 auto，
   隐藏工具栏后只剩我们，因此必须由面板自己把这条链撑满整行。 */
/* 通话中：宿主的 row 带 container-type:inline-size，座位又长在 display:contents
   的 anchor 里，父链宽度不可靠。面板因此绝对定位到输入卡片上，横向铺满，
   视觉与全局通话条同构；卡片本身由宿主撑高，不会遮住上面的内容。 */
[data-slot="${SLOTS.composer}"]:has(.vg-panel) {
  position: static !important;
}
/* 面板自己带一套变量：浮条的 --vg-* 定义在 .vg-call 作用域里，面板不在
   那棵树上，取不到就会让边框、底色、分隔线整条失效。 */
.vg-panel {
  --vg-text: var(--dsw-alias-label-primary, #1d1d20);
  --vg-muted: var(--dsw-alias-label-secondary, #5f636b);
  --vg-faint: var(--dsw-alias-label-tertiary, #8a8f98);
  --vg-line: var(--dsw-alias-border-secondary, rgba(0, 0, 0, .10));
  --vg-hover: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, .05));
  --vg-blue: var(--dsw-alias-brand-primary, #2f6fed);
  --vg-green: #1f7a58;
  --vg-amber: #a15c00;
  --vg-red: #c2363d;
  position: absolute;
  left: 8px;
  right: 8px;
  /* 贴着卡片底部向上长：卡片高度由宿主按内容决定，贴底才不会被裁 */
  bottom: 8px;
  z-index: 2;
  box-sizing: border-box;
  /* 与浮条同一套内边距节奏，让三段结构看起来是一家人 */
  padding: 6px 8px 8px;
  border-radius: var(--dsw-radius-md, 12px);
  background: var(--dsw-alias-bg-elevated, #fff);
  border: 1px solid var(--vg-line);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
/* 拖出来之后：收窄成一张浮卡，压在内容之上，输入框重新露出来 */
.vg-panel.floating {
  width: 340px;
  max-width: calc(100vw - 16px);
  z-index: 40;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .18);
  will-change: transform;
}
.vg-panel.floating .vg-panel-scene { max-height: 160px; }
.vg-panel-dock {
  flex: none; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px;
  display: grid; place-items: center; background: transparent; color: var(--vg-muted);
  font-size: 12px; cursor: pointer;
}
.vg-panel-dock:hover { background: var(--vg-hover); color: var(--vg-text); }
/* 标题栏是拖动把手 */
.vg-panel-head { cursor: grab; touch-action: none; user-select: none; }
.vg-panel.floating .vg-panel-head { cursor: grab; }
.vg-panel-head:active { cursor: grabbing; }
.vg-panel-head {
  display: flex; align-items: center; gap: 8px; min-width: 0;
  height: 26px; padding: 0 4px;
}
.vg-panel-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--vg-blue); flex: none; }
.vg-panel-dot-listening, .vg-panel-dot-speaking { background: var(--vg-green); }
.vg-panel-dot-thinking { background: var(--vg-amber); }
.vg-panel-dot-error { background: var(--vg-red); }
.vg-panel-title { flex: none; font-size: 13px; font-weight: 500; color: var(--vg-text); white-space: nowrap; }
.vg-panel-status {
  flex: 1 1 auto; min-width: 0; font-size: 13px; color: var(--vg-muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums;
}
.vg-panel-time { flex: none; font-size: 13px; color: var(--vg-muted); font-variant-numeric: tabular-nums; }

/* 中间：你 / AI。说话人靠颜色和字重区分——「你」是次要色，「AI」是正文色
   加一点字重，和浮条 .vg-row.ai .vg-who 同一规则。 */
.vg-panel-scene {
  display: grid; align-content: start; gap: 6px; min-width: 0;
  max-height: 118px; overflow: auto; padding: 8px 4px 2px;
  border-top: 1px solid var(--vg-line);
  scrollbar-width: thin;
}
.vg-panel-row { display: grid; grid-template-columns: 26px 1fr; gap: 8px; min-width: 0; align-items: start; }
.vg-panel-who {
  font-size: 12px; line-height: 1.6; color: var(--vg-muted); font-weight: 500;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.vg-panel-row.ai .vg-panel-who { color: var(--vg-text); font-weight: 600; }
.vg-panel-text {
  font-size: 13px; line-height: 1.6; color: var(--vg-muted);
  word-break: break-word; white-space: pre-wrap; min-width: 0;
}
/* AI 的发言是正文：更深的颜色，读起来是一段回答而不是旁白 */
.vg-panel-row.ai .vg-panel-text { color: var(--vg-text); }

/* 深色主题：浮条靠 [data-theme] 切换，面板跟随同一套信号 */
:is([data-theme="dark"], .dsh-dark, html[class*="dark"]) .vg-panel {
  --vg-text: var(--dsw-alias-label-primary, #f5f5f6);
  --vg-muted: var(--dsw-alias-label-secondary, #a8adb5);
  --vg-faint: var(--dsw-alias-label-tertiary, #8a8f98);
  --vg-line: var(--dsw-alias-border-secondary, rgba(255, 255, 255, .13));
  --vg-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, .07));
  --vg-green: #4ade80;
  --vg-amber: #fbbf24;
  --vg-red: #f87171;
}
.vg-panel-hint { margin: 0; padding: 10px 4px 4px; font-size: 12px; color: var(--vg-muted); border-top: 1px solid var(--vg-line); }

/* 底部一格：静音 / 播放 / 挂断——铺满整行、平分宽度，与浮条 .vg-controls 同构 */
.vg-panel-controls {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 4px 0; border-top: 1px solid var(--vg-line);
}
.vg-panel-btn {
  /* 三个按钮平分一行，但内容居中成一簇，不跟着宽度被拉开 */
  flex: 1 1 0; min-width: 0; max-width: 168px;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 32px; padding: 0 10px; box-sizing: border-box;
  border: 0; border-radius: var(--dsw-radius-md, 8px);
  background: transparent; color: var(--vg-text);
  font: inherit; font-size: 13px; cursor: pointer;
  white-space: nowrap;
  transition: background .12s ease, color .12s ease;
}
.vg-panel-btn:hover:not(:disabled) { background: var(--vg-hover); }
.vg-panel-btn:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-panel-btn.on { background: var(--vg-hover); }
/* Agent-driven mute: the mic is closed but not by you, so it reads as amber
   rather than the neutral manual-mute state. */
.vg-panel-btn.auto { background: color-mix(in srgb, var(--vg-amber) 12%, transparent); color: var(--vg-amber); }
.vg-panel-btn.hang { color: var(--vg-red); }
.vg-panel-btn.hang:hover:not(:disabled) { background: color-mix(in srgb, var(--vg-red) 10%, transparent); }
.vg-panel-btn:disabled { opacity: .5; cursor: default; }.vg-panel-btn:disabled { opacity: .5; cursor: default; }
.vg-panel-btn.on { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 38%, var(--vg-line)); }
.vg-panel-btn.hang { color: var(--vg-red); border-color: color-mix(in srgb, var(--vg-red) 34%, var(--vg-line)); }
.vg-panel-btn.hang:hover:not(:disabled) { background: color-mix(in srgb, var(--vg-red) 8%, transparent); }
.vg-panel-btn.hang .vg-panel-ico svg { transform: rotate(135deg); }
.vg-panel-ico { display: grid; place-items: center; flex: none; }
.vg-panel-ico svg { width: 16px; height: 16px; display: block; }
`;
function installStyles() {
  if (typeof document === "undefined" || !document.head) return () => {
  };
  if (document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) !== null) return () => {
  };
  const style = document.createElement("style");
  style.dataset.plugin = "dsh-voice-global";
  style.dataset.pluginCss = STYLE_ID;
  style.textContent = `${TOKENS}
${PANEL}
${SIDEBAR_CSS}
${CALL_CSS}
${COMPOSER_CSS}
${SETTINGS_CSS}
${VOICE_PREVIEW_CSS}`;
  document.head.appendChild(style);
  return () => style.remove();
}

// src/ui/dom.js
var SVG_NS = "http://www.w3.org/2000/svg";
var PHONE_PATH = "M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z";
var el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== void 0) node.textContent = text;
  return node;
};
var icon = (d, options = {}) => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (options.stroke === false) {
    svg.setAttribute("fill", "currentColor");
  } else {
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
  }
  for (const part of Array.isArray(d) ? d : [d]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", part);
    if (options.transform) path.setAttribute("transform", options.transform);
    svg.appendChild(path);
  }
  return svg;
};
var MIC_ICON = ["M9 3.5h6v10a3 3 0 0 1-6 0z", "M5.5 11.5a6.5 6.5 0 0 0 13 0", "M12 18v3"];
var SPEAKER_ICON = ["M4 9.5h3l4-3v11l-4-3H4z", "M15.5 9a4 4 0 0 1 0 6"];
var PIN_ICON = ["M12 16v5", "M9.5 4h5l-1 6 3 3v1h-9v-1l3-3z"];
var MINUS_ICON = ["M5 12h14"];
var CHEVRON_ICON = { down: ["M6 9l6 6 6-6"], up: ["M6 15l6-6 6 6"] };
var moreIcon = () => {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const cx of [5, 12, 19]) {
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", String(cx));
    dot.setAttribute("cy", "12");
    dot.setAttribute("r", "1.7");
    dot.setAttribute("fill", "currentColor");
    svg.appendChild(dot);
  }
  return svg;
};

// src/ui/dock/bar.js
function createBar() {
  const bar = el("div", "vg-bar");
  bar.appendChild(el("span", "vg-dot"));
  const status = el("div", "vg-status", t("连接中…", "Connecting…"));
  bar.appendChild(status);
  const timer = el("span", "vg-time vg-timer", "00:00");
  bar.appendChild(timer);
  const sizeButton = el("button", "vg-ibtn vg-icon-btn vg-size");
  sizeButton.type = "button";
  sizeButton.title = t("展开对话", "Show transcript");
  sizeButton.setAttribute("aria-label", t("展开对话", "Show transcript"));
  sizeButton.setAttribute("aria-expanded", "false");
  const sizeGlyph = icon(CHEVRON_ICON.down);
  sizeButton.appendChild(sizeGlyph);
  bar.appendChild(sizeButton);
  const moreButton = el("button", "vg-ibtn vg-icon-btn vg-more");
  moreButton.type = "button";
  moreButton.title = t("更多", "More");
  moreButton.setAttribute("aria-label", t("更多", "More"));
  moreButton.setAttribute("aria-haspopup", "menu");
  moreButton.setAttribute("aria-expanded", "false");
  moreButton.appendChild(moreIcon());
  bar.appendChild(moreButton);
  const hang = el("button", "vg-ibtn hang vg-hang");
  hang.type = "button";
  hang.title = t("挂断", "Hang up");
  hang.setAttribute("aria-label", t("挂断", "Hang up"));
  hang.appendChild(icon(PHONE_PATH, { stroke: false, transform: "rotate(135 12 12)" }));
  bar.appendChild(hang);
  return { bar, status, timer, sizeButton, sizeGlyph, moreButton, hang };
}

// src/ui/dock/error-card.js
function errorText(state) {
  const error51 = state?.error;
  if (typeof error51 === "string") return error51 || t("出错了", "Something went wrong");
  if (error51 && typeof error51 === "object") {
    if (typeof error51.reason === "string" && error51.reason !== "") {
      const label = STAGE_LABEL[error51.stage] ?? t("语音服务", "Speech service");
      return t(`${label}失败 · ${error51.reason}`, `${label} failed · ${error51.reason}`);
    }
    if (typeof error51.message === "string" && error51.message !== "") return error51.message;
  }
  return t("出错了", "Something went wrong");
}
var statusFor = (state, compactStatus = false) => {
  if (state.phase === "error") return errorText(state);
  if (state.phase === "starting") return t("连接中…", "Connecting…");
  if ((state.micMuted === true || state.autoMuted === true) && (state.phase === "listening" || state.recording)) {
    return state.autoMuted === true && state.micMuted !== true ? t("AI 工作中 · 麦克风已自动静音", "Agent is working · microphone auto-muted") : t("麦克风已静音", "Microphone muted");
  }
  if (state.recording) return t("正在听你说…", "Listening to you…");
  if (state.phase === "speaking" && state.speakingKind === "answer") return t("AI 正在说话", "AI is speaking");
  const activity = String(state.activity || "");
  if (state.agentActive === true || state.phase === "thinking" || state.speakingKind === "filler") {
    if (state.stage === "transcribing") return t("正在识别…", "Transcribing…");
    if (state.stage === "queued") return t("等上一轮回答完", "After the previous answer");
    return t(
      `深度求索${activity === "" ? "" : ` · ${activity}`}…`,
      `DeepSeek working${activity === "" ? "" : ` · ${activity}`}…`
    );
  }
  return compactStatus ? t("在听", "Listening") : t("在听 · 直接说话", "Listening · just talk");
};
var STAGE_LABEL = { asr: "识别", tts: "合成", session: "会话", microphone: "麦克风", speech: "语音服务" };
function createErrorCard({ channel }) {
  const node = el("div", "vg-error-card");
  const head = el("div", "vg-error-head");
  const text = el("div", "vg-error-text");
  const more = el("button", "vg-error-more", t("展开", "Show more"));
  more.type = "button";
  more.hidden = true;
  const actions = el("div", "vg-error-actions");
  const retry = el("button", "vg-error-btn primary", t("重试", "Retry"));
  retry.type = "button";
  const settings = el("button", "vg-error-btn", t("打开麦克风设置", "Open microphone settings"));
  settings.type = "button";
  const hint = el("div", "vg-error-hint", t(
    "打不开时：系统设置 → 隐私与安全性 → 麦克风 → 勾选 DeepSeek Harness。",
    "If it does not open: System Settings → Privacy & Security → Microphone → enable DeepSeek Harness."
  ));
  hint.hidden = true;
  actions.append(retry, settings);
  node.append(head, text, more, actions, hint);
  let expanded = false;
  let rendered = null;
  let retrying = false;
  more.addEventListener("click", () => {
    expanded = !expanded;
    node.dataset.expanded = String(expanded);
    more.textContent = expanded ? t("收起", "Show less") : t("展开", "Show more");
  });
  retry.addEventListener("click", async () => {
    if (retrying) return;
    if (channel.getSnapshot?.().phase !== "error") return;
    retrying = true;
    retry.disabled = true;
    retry.textContent = t("重试中…", "Retrying…");
    try {
      const target = channel.targetSessionId ?? void 0;
      await channel.stop();
      if (channel.getSnapshot?.().phase !== "idle") return;
      await channel.start(target === void 0 ? {} : { selfSessionId: target });
    } finally {
      retrying = false;
      retry.disabled = false;
      retry.textContent = t("重试", "Retry");
    }
  });
  settings.addEventListener("click", () => {
    try {
      const opened = globalThis.window?.open?.("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone", "_blank");
      if (opened === null || opened === void 0) throw new Error("refused");
    } catch {
      settings.hidden = true;
      hint.hidden = false;
    }
  });
  const render = (state) => {
    if (state.phase !== "error") {
      node.hidden = true;
      rendered = null;
      return;
    }
    node.hidden = false;
    if (state.error !== rendered) {
      rendered = state.error;
      expanded = false;
      node.dataset.expanded = "false";
      more.textContent = t("展开", "Show more");
      const parts = failureParts(state.error);
      const label = STAGE_LABEL[parts.details?.stage] ?? STAGE_LABEL[state.error?.stage] ?? "";
      head.textContent = label === "" ? t("通话出错了", "The call failed") : t(`${label}出错了`, `${label} failed`);
      text.textContent = errorText(state);
      const mic = parts.code === "microphone" || state.error?.stage === "microphone";
      settings.hidden = !mic;
      hint.hidden = !mic;
    }
    if (text.scrollHeight > text.clientHeight + 1) more.hidden = false;
  };
  return { node, render };
}

// src/ui/dock/pill.js
function createPill() {
  const pill = el("div", "vg-pill");
  pill.hidden = true;
  pill.setAttribute("role", "button");
  pill.setAttribute("aria-label", t("展开语音通话窗口", "Expand the call window"));
  pill.tabIndex = 0;
  pill.appendChild(el("span", "vg-dot"));
  const pillTime = el("span", "vg-pill-time", "00:00");
  pill.appendChild(pillTime);
  const pillName = el("span", "vg-pill-name", t("通话中", "In call"));
  pill.appendChild(pillName);
  const pillHang = el("button", "vg-pill-hang");
  pillHang.type = "button";
  pillHang.title = t("挂断", "Hang up");
  pillHang.appendChild(icon(PHONE_PATH, { stroke: false, transform: "rotate(135 12 12)" }));
  pill.appendChild(pillHang);
  return { pill, pillTime, pillName, pillHang };
}

// src/ui/dock/index.js
function attachDock(ctx, channel, gate = {}, helpers = {}) {
  const matchesHotkey = helpers.matchesHotkey ?? (() => false);
  if (typeof document === "undefined" || document.body === void 0) return () => {
  };
  let seatObserver = null;
  if (!channel || typeof channel.getSnapshot !== "function") return () => {
  };
  const layer = el("div", "vg-call-layer");
  const call = el("div", "vg-call");
  call.hidden = true;
  call.setAttribute("role", "dialog");
  call.setAttribute("aria-label", t("语音通话", "Voice call"));
  const { bar, status, timer, sizeButton, sizeGlyph, moreButton, hang } = createBar();
  const errorCard = createErrorCard({ channel });
  const scene = el("div", "vg-scene");
  const row = (className, who, withLine = false) => {
    const node = el("div", `vg-row${className === "" ? "" : ` ${className}`}`);
    node.appendChild(el("span", "vg-who", who));
    const text = el("span", "vg-text");
    let tag = null;
    if (withLine) {
      const line = el("div", "vg-line");
      line.appendChild(text);
      tag = el("span", "vg-tag", t("垫音 · 不是回答", "Filler · not the answer"));
      tag.hidden = true;
      line.appendChild(tag);
      node.appendChild(line);
    } else {
      node.appendChild(text);
    }
    scene.appendChild(node);
    return { node, text, tag };
  };
  const meRow = row("", t("你", "You"));
  const aiRow = row("ai", "AI", true);
  const controls = el("div", "vg-controls sep");
  const action = (paths, label, extra = "") => {
    const button = el("button", `vg-action${extra === "" ? "" : ` ${extra}`}`);
    button.type = "button";
    button.appendChild(icon(paths, extra === "hang" ? { stroke: false, transform: "rotate(135 12 12)" } : {}));
    const labelNode = el("span", "vg-action-label", label);
    button.appendChild(labelNode);
    controls.appendChild(button);
    return { button, label: labelNode };
  };
  const micControl = action(MIC_ICON, t("静音", "Mute"));
  const speakerControl = action(SPEAKER_ICON, t("播放", "Speaker"));
  const hangControl = action(PHONE_PATH, t("挂断", "Hang up"), "hang");
  const menu = el("div", "vg-menu");
  menu.hidden = true;
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", t("通话选项", "Call options"));
  const menuItem = (className, glyph, label) => {
    const button = el("button", `vg-menu-item ${className}`);
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.appendChild(glyph);
    button.appendChild(el("span", "", label));
    menu.appendChild(button);
    return button;
  };
  const minButton = menuItem("vg-min", icon(MINUS_ICON), t("收起成胶囊", "Collapse to pill"));
  const pinButton = menuItem("vg-pin", icon(PIN_ICON), t("钉在右下角", "Pin to the corner"));
  call.appendChild(bar);
  call.appendChild(errorCard.node);
  call.appendChild(scene);
  call.appendChild(controls);
  call.appendChild(menu);
  layer.appendChild(call);
  const { pill, pillTime, pillName, pillHang } = createPill();
  layer.appendChild(pill);
  const fallback = el("button", "vg-fallback");
  fallback.type = "button";
  fallback.appendChild(icon(PHONE_PATH, { stroke: false, transform: "rotate(-8 12 12)" }));
  fallback.appendChild(el("span", "", t("语音通话", "Voice call")));
  fallback.hidden = true;
  fallback.addEventListener("click", () => {
    if (typeof gate.dial === "function") void gate.dial(channel, {});
    else void channel.start();
  });
  layer.appendChild(fallback);
  let fallbackEnabled = false;
  const onEntryFailed = () => {
    fallbackEnabled = true;
    update();
  };
  const offEntryFailed = appBus.on(BUS.entryFailed, onEntryFailed);
  document.body.appendChild(layer);
  const readWindowState = () => {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE.window) ?? "{}");
      return raw !== null && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  };
  const writeWindowState = (patch) => {
    try {
      localStorage.setItem(STORAGE.window, JSON.stringify({ ...readWindowState(), ...patch }));
    } catch {
    }
  };
  const stored = readWindowState();
  const CALL_SIZES = {
    compact: { width: 300, height: 82 },
    full: { width: 300, height: 300 }
  };
  const PILL_WIDTH = 176;
  const PILL_HEIGHT = 38;
  const toSize = (value) => Object.hasOwn(CALL_SIZES, value) ? value : "compact";
  const storedNumber = (value, fallback2) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback2;
  let size = toSize(stored.size);
  let pinned = stored.pinned !== false;
  let minimized = stored.minimized === true;
  let manualPosition = {
    x: Number.isFinite(stored.x) ? stored.x : null,
    y: Number.isFinite(stored.y) ? stored.y : null
  };
  let position = {
    x: storedNumber(stored.x, 0),
    y: storedNumber(stored.y, 0)
  };
  const clampRect = (x, y, width, height) => {
    const margin = 8;
    const maxX = Math.max(margin, window.innerWidth - width - margin);
    const maxY = Math.max(margin, window.innerHeight - Math.min(height, window.innerHeight - 2 * margin) - margin);
    return {
      x: Math.min(Math.max(margin, x), maxX),
      y: Math.min(Math.max(margin, y), maxY)
    };
  };
  const dockSize = () => {
    const box = CALL_SIZES[size];
    return {
      width: Math.min(box.width, window.innerWidth - 16),
      height: Math.min(box.height, window.innerHeight - 24)
    };
  };
  const cornerPosition = (width, height) => ({
    x: Math.max(8, window.innerWidth - width - 24),
    y: Math.max(8, window.innerHeight - height - 24)
  });
  const applyPosition = () => {
    const { width, height } = dockSize();
    call.dataset.size = size;
    call.dataset.pinned = String(pinned);
    pinButton.hidden = pinned;
    call.style.left = "0px";
    call.style.top = "0px";
    const rendered = call.getBoundingClientRect();
    const liveHeight = rendered.height > 0 ? rendered.height : height;
    const anchor = pinned ? cornerPosition(width, liveHeight) : {
      x: manualPosition.x ?? Math.max(8, window.innerWidth - width - 24),
      y: manualPosition.y ?? 52
    };
    position = clampRect(anchor.x, anchor.y, width, liveHeight);
    call.style.left = `${position.x}px`;
    call.style.top = `${position.y}px`;
    sizeButton.title = size === "full" ? t("收起对话", "Hide transcript") : t("展开对话", "Show transcript");
    sizeButton.setAttribute("aria-label", sizeButton.title);
    sizeButton.setAttribute("aria-expanded", size === "full" ? "true" : "false");
    sizeGlyph.replaceChildren(icon(CHEVRON_ICON[size === "full" ? "up" : "down"]));
    const pillPosition = clampRect(position.x, position.y, PILL_WIDTH, PILL_HEIGHT);
    pill.style.left = `${pillPosition.x}px`;
    pill.style.top = `${pillPosition.y}px`;
  };
  const persistGeometry = () => {
    writeWindowState({ size, pinned, x: manualPosition.x, y: manualPosition.y });
  };
  const hostIsDark = () => {
    const root = document.documentElement;
    const theme = root?.dataset?.theme ?? root?.getAttribute?.("data-theme");
    if (theme === "dark") return true;
    if (theme === "light") return false;
    const className = String(root?.className ?? "");
    if (/(^|\s)dark(\s|$)/.test(className)) return true;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches === true;
  };
  const resolveSkin = () => {
    const chosen = loadSettings().skin || "auto";
    if (chosen === "night" || chosen === "paper") return chosen === "night" ? "night" : "day";
    return hostIsDark() ? "night" : "day";
  };
  let paintedSkin = resolveSkin();
  const applySkin = () => {
    paintedSkin = resolveSkin();
    call.dataset.skin = paintedSkin;
    pill.dataset.skin = paintedSkin;
  };
  let snapshot = channel.getSnapshot();
  let previousPhase = snapshot.phase;
  const shortText = (text) => {
    const value = String(text ?? "").replace(/\s+/g, " ").trim();
    return value.length > 180 ? `${value.slice(0, 180)}…` : value;
  };
  const update = () => {
    snapshot = channel.getSnapshot();
    const active = snapshot.phase !== "idle";
    if (snapshot.phase === "starting" && previousPhase === "idle") minimized = false;
    if (snapshot.phase === "error") minimized = false;
    if (snapshot.phase === "error" && size !== "full") size = "full";
    previousPhase = snapshot.phase;
    call.hidden = !active || minimized;
    pill.hidden = !active || !minimized;
    fallback.hidden = active || !fallbackEnabled;
    if (!active) {
      menu.hidden = true;
      moreButton.setAttribute("aria-expanded", "false");
      return;
    }
    applyPosition();
    applySkin();
    const mode = snapshot.phase === "error" ? "error" : snapshot.recording ? "recording" : snapshot.phase === "speaking" ? "speaking" : snapshot.phase === "thinking" ? "thinking" : "listening";
    call.dataset.mode = mode;
    status.textContent = statusFor(snapshot, size === "compact");
    status.title = status.textContent;
    errorCard.render(snapshot);
    const clock = clockText(snapshot.duration);
    timer.textContent = clock;
    pillTime.textContent = clock;
    pillName.textContent = snapshot.phase === "error" ? t("出错", "Error") : snapshot.recording ? t("在听你说…", "Listening") : snapshot.phase === "thinking" ? snapshot.stage === "queued" ? t("等上一轮", "Queued") : snapshot.stage === "transcribing" ? t("识别中", "Transcribing") : t("思考中", "Thinking") : snapshot.phase === "speaking" ? t("AI 说话中", "AI speaking") : snapshot.phase === "starting" ? t("连接中", "Connecting") : t("在听", "Listening");
    call.setAttribute("aria-label", `${t("语音通话", "Voice call")} · ${status.textContent}`);
    const user = shortText(snapshot.userText);
    const ai = shortText(snapshot.assistantText);
    meRow.text.textContent = user;
    meRow.node.classList.toggle("has-text", user !== "");
    const fillerPlaying = snapshot.speakingKind === "filler";
    if (aiRow.tag) aiRow.tag.hidden = !fillerPlaying;
    if (fillerPlaying) {
      const fillerText2 = channel.fillerJob?.text ?? channel.fillerText();
      aiRow.text.textContent = fillerText2;
      aiRow.node.classList.add("has-text");
    } else if (ai === "" && mode === "thinking" && snapshot.stage !== "transcribing" && snapshot.stage !== "queued") {
      aiRow.text.textContent = t("正在想…", "Thinking…");
      aiRow.node.classList.add("has-text");
    } else {
      aiRow.text.textContent = ai;
      aiRow.node.classList.toggle("has-text", ai !== "");
    }
    scene.scrollTop = scene.scrollHeight;
    const micMuted = snapshot.micMuted === true || snapshot.autoMuted === true;
    micControl.button.classList.toggle("on", micMuted);
    micControl.button.classList.toggle("auto", snapshot.autoMuted === true && snapshot.micMuted !== true);
    micControl.button.title = snapshot.autoMuted === true && snapshot.micMuted !== true ? t("AI 思考中已自动静音，点一下开麦", "Auto-muted while the agent works; tap to open") : snapshot.micMuted ? t("取消静音", "Unmute") : t("静音", "Mute");
    micControl.label.textContent = snapshot.micMuted === true ? t("取消静音", "Unmute") : snapshot.autoMuted === true ? t("自动静音", "Auto-muted") : t("静音", "Mute");
    const speakerMuted = snapshot.speakerMuted === true;
    speakerControl.button.classList.toggle("on", speakerMuted);
    speakerControl.label.textContent = speakerMuted ? t("静音", "Muted") : t("播放", "Speaker");
    speakerControl.button.title = speakerMuted ? t("恢复播放", "Unmute the reply") : t("静音播放", "Mute the reply");
    pinButton.hidden = pinned;
    pill.classList.toggle("is-error", snapshot.phase === "error");
  };
  const collapse = () => {
    minimized = true;
    writeWindowState({ minimized: true });
    update();
  };
  const expand = () => {
    minimized = false;
    writeWindowState({ minimized: false });
    update();
  };
  const closeMenu = (returnFocus = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    moreButton.setAttribute("aria-expanded", "false");
    if (returnFocus) moreButton.focus();
  };
  const openMenu = () => {
    menu.hidden = false;
    moreButton.setAttribute("aria-expanded", "true");
    const first = [...menu.querySelectorAll("button")].find((button) => !button.hidden);
    first?.focus();
  };
  moreButton.addEventListener("click", () => {
    if (menu.hidden) openMenu();
    else closeMenu();
  });
  minButton.addEventListener("click", () => {
    closeMenu();
    collapse();
  });
  pill.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    expand();
  });
  pill.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    expand();
  });
  micControl.button.addEventListener("click", () => {
    channel.toggleMicMute();
  });
  speakerControl.button.addEventListener("click", () => {
    channel.toggleSpeakerMute();
  });
  hang.addEventListener("click", () => void channel.stop());
  hangControl.button.addEventListener("click", () => void channel.stop());
  pillHang.addEventListener("click", (event) => {
    event.stopPropagation();
    void channel.stop();
  });
  sizeButton.addEventListener("click", () => {
    size = size === "full" ? "compact" : "full";
    persistGeometry();
    update();
  });
  pinButton.addEventListener("click", () => {
    if (pinned) {
      pinned = false;
      manualPosition = { x: position.x, y: position.y };
    } else {
      pinned = true;
    }
    closeMenu(true);
    persistGeometry();
    update();
  });
  const onDocPointerDown = (event) => {
    if (menu.hidden) return;
    if (menu.contains(event.target) || moreButton.contains(event.target)) return;
    closeMenu();
  };
  const onMenuKey = (event) => {
    if (event.key !== "Escape" || menu.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu(true);
  };
  document.addEventListener("pointerdown", onDocPointerDown);
  window.addEventListener("keydown", onMenuKey);
  let drag = null;
  const startDrag = (event) => {
    if (event.button !== void 0 && event.button !== 0) return;
    if (event.target.closest("button")) return;
    const rect = call.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, pointerId: event.pointerId };
    if (pinned) {
      pinned = false;
      manualPosition = { x: rect.left, y: rect.top };
    }
    call.style.transition = "none";
    document.body.style.userSelect = "none";
    try {
      call.setPointerCapture(event.pointerId);
    } catch {
    }
    event.preventDefault();
  };
  const moveDrag = (event) => {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    manualPosition = { x: event.clientX - drag.dx, y: event.clientY - drag.dy };
    applyPosition();
  };
  const endDrag = (event) => {
    if (drag === null || event.pointerId !== void 0 && event.pointerId !== drag.pointerId) return;
    drag = null;
    call.style.transition = "";
    document.body.style.userSelect = "";
    persistGeometry();
  };
  bar.addEventListener("pointerdown", startDrag);
  call.addEventListener("pointermove", moveDrag);
  call.addEventListener("pointerup", endDrag);
  call.addEventListener("pointercancel", endDrag);
  const onShowWindow = () => {
    minimized = false;
    writeWindowState({ minimized: false });
    update();
  };
  const onResize = () => {
    applyPosition();
  };
  const onSkinChanged = () => {
    applySkin();
  };
  const offShowWindow = appBus.on(BUS.showWindow, onShowWindow);
  const offSkinChanged = appBus.on(BUS.skinChanged, onSkinChanged);
  window.addEventListener("resize", onResize);
  const themeObserver = typeof MutationObserver === "function" ? new MutationObserver(() => {
    applySkin();
  }) : null;
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const themeQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
  const onThemeQuery = () => {
    applySkin();
  };
  themeQuery?.addEventListener?.("change", onThemeQuery);
  const onKey = (event) => {
    if (!matchesHotkey(event, loadSettings().hotkey)) return;
    if (channel.getSnapshot().phase === "idle") {
      if (typeof gate.dial === "function") void gate.dial(channel, {});
      else void channel.start();
    } else {
      void channel.stop();
    }
  };
  window.addEventListener("keydown", onKey);
  const unsubscribe = channel.subscribe(update);
  update();
  return () => {
    unsubscribe();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keydown", onMenuKey);
    document.removeEventListener("pointerdown", onDocPointerDown);
    window.removeEventListener("resize", onResize);
    offShowWindow();
    offSkinChanged();
    offEntryFailed();
    themeObserver?.disconnect();
    themeQuery?.removeEventListener?.("change", onThemeQuery);
    seatObserver?.disconnect();
    seatObserver = null;
    layer.remove();
    void channel.stop();
  };
}

// node_modules/zod/v4/classic/external.js
var external_exports = {};
__export(external_exports, {
  $brand: () => $brand,
  $input: () => $input,
  $output: () => $output,
  NEVER: () => NEVER,
  TimePrecision: () => TimePrecision,
  ZodAny: () => ZodAny,
  ZodArray: () => ZodArray,
  ZodBase64: () => ZodBase64,
  ZodBase64URL: () => ZodBase64URL,
  ZodBigInt: () => ZodBigInt,
  ZodBigIntFormat: () => ZodBigIntFormat,
  ZodBoolean: () => ZodBoolean,
  ZodCIDRv4: () => ZodCIDRv4,
  ZodCIDRv6: () => ZodCIDRv6,
  ZodCUID: () => ZodCUID,
  ZodCUID2: () => ZodCUID2,
  ZodCatch: () => ZodCatch,
  ZodCodec: () => ZodCodec,
  ZodCustom: () => ZodCustom,
  ZodCustomStringFormat: () => ZodCustomStringFormat,
  ZodDate: () => ZodDate,
  ZodDefault: () => ZodDefault,
  ZodDiscriminatedUnion: () => ZodDiscriminatedUnion,
  ZodE164: () => ZodE164,
  ZodEmail: () => ZodEmail,
  ZodEmoji: () => ZodEmoji,
  ZodEnum: () => ZodEnum,
  ZodError: () => ZodError,
  ZodExactOptional: () => ZodExactOptional,
  ZodFile: () => ZodFile,
  ZodFirstPartyTypeKind: () => ZodFirstPartyTypeKind,
  ZodFunction: () => ZodFunction,
  ZodGUID: () => ZodGUID,
  ZodIPv4: () => ZodIPv4,
  ZodIPv6: () => ZodIPv6,
  ZodISODate: () => ZodISODate,
  ZodISODateTime: () => ZodISODateTime,
  ZodISODuration: () => ZodISODuration,
  ZodISOTime: () => ZodISOTime,
  ZodIntersection: () => ZodIntersection,
  ZodIssueCode: () => ZodIssueCode,
  ZodJWT: () => ZodJWT,
  ZodKSUID: () => ZodKSUID,
  ZodLazy: () => ZodLazy,
  ZodLiteral: () => ZodLiteral,
  ZodMAC: () => ZodMAC,
  ZodMap: () => ZodMap,
  ZodNaN: () => ZodNaN,
  ZodNanoID: () => ZodNanoID,
  ZodNever: () => ZodNever,
  ZodNonOptional: () => ZodNonOptional,
  ZodNull: () => ZodNull,
  ZodNullable: () => ZodNullable,
  ZodNumber: () => ZodNumber,
  ZodNumberFormat: () => ZodNumberFormat,
  ZodObject: () => ZodObject,
  ZodOptional: () => ZodOptional,
  ZodPipe: () => ZodPipe,
  ZodPrefault: () => ZodPrefault,
  ZodPreprocess: () => ZodPreprocess,
  ZodPromise: () => ZodPromise,
  ZodReadonly: () => ZodReadonly,
  ZodRealError: () => ZodRealError,
  ZodRecord: () => ZodRecord,
  ZodSet: () => ZodSet,
  ZodString: () => ZodString,
  ZodStringFormat: () => ZodStringFormat,
  ZodSuccess: () => ZodSuccess,
  ZodSymbol: () => ZodSymbol,
  ZodTemplateLiteral: () => ZodTemplateLiteral,
  ZodTransform: () => ZodTransform,
  ZodTuple: () => ZodTuple,
  ZodType: () => ZodType,
  ZodULID: () => ZodULID,
  ZodURL: () => ZodURL,
  ZodUUID: () => ZodUUID,
  ZodUndefined: () => ZodUndefined,
  ZodUnion: () => ZodUnion,
  ZodUnknown: () => ZodUnknown,
  ZodVoid: () => ZodVoid,
  ZodXID: () => ZodXID,
  ZodXor: () => ZodXor,
  _ZodString: () => _ZodString,
  _default: () => _default2,
  _function: () => _function,
  any: () => any,
  array: () => array,
  base64: () => base642,
  base64url: () => base64url2,
  bigint: () => bigint2,
  boolean: () => boolean2,
  catch: () => _catch2,
  check: () => check,
  cidrv4: () => cidrv42,
  cidrv6: () => cidrv62,
  clone: () => clone,
  codec: () => codec,
  coerce: () => coerce_exports,
  config: () => config,
  core: () => core_exports2,
  cuid: () => cuid3,
  cuid2: () => cuid22,
  custom: () => custom,
  date: () => date3,
  decode: () => decode2,
  decodeAsync: () => decodeAsync2,
  describe: () => describe2,
  discriminatedUnion: () => discriminatedUnion,
  e164: () => e1642,
  email: () => email2,
  emoji: () => emoji2,
  encode: () => encode2,
  encodeAsync: () => encodeAsync2,
  endsWith: () => _endsWith,
  enum: () => _enum2,
  exactOptional: () => exactOptional,
  file: () => file,
  flattenError: () => flattenError,
  float32: () => float32,
  float64: () => float64,
  formatError: () => formatError,
  fromJSONSchema: () => fromJSONSchema,
  function: () => _function,
  getErrorMap: () => getErrorMap,
  globalRegistry: () => globalRegistry,
  gt: () => _gt,
  gte: () => _gte,
  guid: () => guid2,
  hash: () => hash,
  hex: () => hex2,
  hostname: () => hostname2,
  httpUrl: () => httpUrl,
  includes: () => _includes,
  instanceof: () => _instanceof,
  int: () => int,
  int32: () => int32,
  int64: () => int64,
  intersection: () => intersection,
  invertCodec: () => invertCodec,
  ipv4: () => ipv42,
  ipv6: () => ipv62,
  iso: () => iso_exports,
  json: () => json,
  jwt: () => jwt,
  keyof: () => keyof,
  ksuid: () => ksuid2,
  lazy: () => lazy,
  length: () => _length,
  literal: () => literal,
  locales: () => locales_exports,
  looseObject: () => looseObject,
  looseRecord: () => looseRecord,
  lowercase: () => _lowercase,
  lt: () => _lt,
  lte: () => _lte,
  mac: () => mac2,
  map: () => map,
  maxLength: () => _maxLength,
  maxSize: () => _maxSize,
  meta: () => meta2,
  mime: () => _mime,
  minLength: () => _minLength,
  minSize: () => _minSize,
  multipleOf: () => _multipleOf,
  nan: () => nan,
  nanoid: () => nanoid2,
  nativeEnum: () => nativeEnum,
  negative: () => _negative,
  never: () => never,
  nonnegative: () => _nonnegative,
  nonoptional: () => nonoptional,
  nonpositive: () => _nonpositive,
  normalize: () => _normalize,
  null: () => _null3,
  nullable: () => nullable,
  nullish: () => nullish2,
  number: () => number2,
  object: () => object,
  optional: () => optional,
  overwrite: () => _overwrite,
  parse: () => parse2,
  parseAsync: () => parseAsync2,
  partialRecord: () => partialRecord,
  pipe: () => pipe,
  positive: () => _positive,
  prefault: () => prefault,
  preprocess: () => preprocess,
  prettifyError: () => prettifyError,
  promise: () => promise,
  property: () => _property,
  readonly: () => readonly,
  record: () => record,
  refine: () => refine,
  regex: () => _regex,
  regexes: () => regexes_exports,
  registry: () => registry,
  safeDecode: () => safeDecode2,
  safeDecodeAsync: () => safeDecodeAsync2,
  safeEncode: () => safeEncode2,
  safeEncodeAsync: () => safeEncodeAsync2,
  safeParse: () => safeParse2,
  safeParseAsync: () => safeParseAsync2,
  set: () => set,
  setErrorMap: () => setErrorMap,
  size: () => _size,
  slugify: () => _slugify,
  startsWith: () => _startsWith,
  strictObject: () => strictObject,
  string: () => string2,
  stringFormat: () => stringFormat,
  stringbool: () => stringbool,
  success: () => success,
  superRefine: () => superRefine,
  symbol: () => symbol,
  templateLiteral: () => templateLiteral,
  toJSONSchema: () => toJSONSchema,
  toLowerCase: () => _toLowerCase,
  toUpperCase: () => _toUpperCase,
  transform: () => transform,
  treeifyError: () => treeifyError,
  trim: () => _trim,
  tuple: () => tuple,
  uint32: () => uint32,
  uint64: () => uint64,
  ulid: () => ulid2,
  undefined: () => _undefined3,
  union: () => union,
  unknown: () => unknown,
  uppercase: () => _uppercase,
  url: () => url,
  util: () => util_exports,
  uuid: () => uuid2,
  uuidv4: () => uuidv4,
  uuidv6: () => uuidv6,
  uuidv7: () => uuidv7,
  void: () => _void2,
  xid: () => xid2,
  xor: () => xor
});

// node_modules/zod/v4/core/index.js
var core_exports2 = {};
__export(core_exports2, {
  $ZodAny: () => $ZodAny,
  $ZodArray: () => $ZodArray,
  $ZodAsyncError: () => $ZodAsyncError,
  $ZodBase64: () => $ZodBase64,
  $ZodBase64URL: () => $ZodBase64URL,
  $ZodBigInt: () => $ZodBigInt,
  $ZodBigIntFormat: () => $ZodBigIntFormat,
  $ZodBoolean: () => $ZodBoolean,
  $ZodCIDRv4: () => $ZodCIDRv4,
  $ZodCIDRv6: () => $ZodCIDRv6,
  $ZodCUID: () => $ZodCUID,
  $ZodCUID2: () => $ZodCUID2,
  $ZodCatch: () => $ZodCatch,
  $ZodCheck: () => $ZodCheck,
  $ZodCheckBigIntFormat: () => $ZodCheckBigIntFormat,
  $ZodCheckEndsWith: () => $ZodCheckEndsWith,
  $ZodCheckGreaterThan: () => $ZodCheckGreaterThan,
  $ZodCheckIncludes: () => $ZodCheckIncludes,
  $ZodCheckLengthEquals: () => $ZodCheckLengthEquals,
  $ZodCheckLessThan: () => $ZodCheckLessThan,
  $ZodCheckLowerCase: () => $ZodCheckLowerCase,
  $ZodCheckMaxLength: () => $ZodCheckMaxLength,
  $ZodCheckMaxSize: () => $ZodCheckMaxSize,
  $ZodCheckMimeType: () => $ZodCheckMimeType,
  $ZodCheckMinLength: () => $ZodCheckMinLength,
  $ZodCheckMinSize: () => $ZodCheckMinSize,
  $ZodCheckMultipleOf: () => $ZodCheckMultipleOf,
  $ZodCheckNumberFormat: () => $ZodCheckNumberFormat,
  $ZodCheckOverwrite: () => $ZodCheckOverwrite,
  $ZodCheckProperty: () => $ZodCheckProperty,
  $ZodCheckRegex: () => $ZodCheckRegex,
  $ZodCheckSizeEquals: () => $ZodCheckSizeEquals,
  $ZodCheckStartsWith: () => $ZodCheckStartsWith,
  $ZodCheckStringFormat: () => $ZodCheckStringFormat,
  $ZodCheckUpperCase: () => $ZodCheckUpperCase,
  $ZodCodec: () => $ZodCodec,
  $ZodCustom: () => $ZodCustom,
  $ZodCustomStringFormat: () => $ZodCustomStringFormat,
  $ZodDate: () => $ZodDate,
  $ZodDefault: () => $ZodDefault,
  $ZodDiscriminatedUnion: () => $ZodDiscriminatedUnion,
  $ZodE164: () => $ZodE164,
  $ZodEmail: () => $ZodEmail,
  $ZodEmoji: () => $ZodEmoji,
  $ZodEncodeError: () => $ZodEncodeError,
  $ZodEnum: () => $ZodEnum,
  $ZodError: () => $ZodError,
  $ZodExactOptional: () => $ZodExactOptional,
  $ZodFile: () => $ZodFile,
  $ZodFunction: () => $ZodFunction,
  $ZodGUID: () => $ZodGUID,
  $ZodIPv4: () => $ZodIPv4,
  $ZodIPv6: () => $ZodIPv6,
  $ZodISODate: () => $ZodISODate,
  $ZodISODateTime: () => $ZodISODateTime,
  $ZodISODuration: () => $ZodISODuration,
  $ZodISOTime: () => $ZodISOTime,
  $ZodIntersection: () => $ZodIntersection,
  $ZodJWT: () => $ZodJWT,
  $ZodKSUID: () => $ZodKSUID,
  $ZodLazy: () => $ZodLazy,
  $ZodLiteral: () => $ZodLiteral,
  $ZodMAC: () => $ZodMAC,
  $ZodMap: () => $ZodMap,
  $ZodNaN: () => $ZodNaN,
  $ZodNanoID: () => $ZodNanoID,
  $ZodNever: () => $ZodNever,
  $ZodNonOptional: () => $ZodNonOptional,
  $ZodNull: () => $ZodNull,
  $ZodNullable: () => $ZodNullable,
  $ZodNumber: () => $ZodNumber,
  $ZodNumberFormat: () => $ZodNumberFormat,
  $ZodObject: () => $ZodObject,
  $ZodObjectJIT: () => $ZodObjectJIT,
  $ZodOptional: () => $ZodOptional,
  $ZodPipe: () => $ZodPipe,
  $ZodPrefault: () => $ZodPrefault,
  $ZodPreprocess: () => $ZodPreprocess,
  $ZodPromise: () => $ZodPromise,
  $ZodReadonly: () => $ZodReadonly,
  $ZodRealError: () => $ZodRealError,
  $ZodRecord: () => $ZodRecord,
  $ZodRegistry: () => $ZodRegistry,
  $ZodSet: () => $ZodSet,
  $ZodString: () => $ZodString,
  $ZodStringFormat: () => $ZodStringFormat,
  $ZodSuccess: () => $ZodSuccess,
  $ZodSymbol: () => $ZodSymbol,
  $ZodTemplateLiteral: () => $ZodTemplateLiteral,
  $ZodTransform: () => $ZodTransform,
  $ZodTuple: () => $ZodTuple,
  $ZodType: () => $ZodType,
  $ZodULID: () => $ZodULID,
  $ZodURL: () => $ZodURL,
  $ZodUUID: () => $ZodUUID,
  $ZodUndefined: () => $ZodUndefined,
  $ZodUnion: () => $ZodUnion,
  $ZodUnknown: () => $ZodUnknown,
  $ZodVoid: () => $ZodVoid,
  $ZodXID: () => $ZodXID,
  $ZodXor: () => $ZodXor,
  $brand: () => $brand,
  $constructor: () => $constructor,
  $input: () => $input,
  $output: () => $output,
  Doc: () => Doc,
  JSONSchema: () => json_schema_exports,
  JSONSchemaGenerator: () => JSONSchemaGenerator,
  NEVER: () => NEVER,
  TimePrecision: () => TimePrecision,
  _any: () => _any,
  _array: () => _array,
  _base64: () => _base64,
  _base64url: () => _base64url,
  _bigint: () => _bigint,
  _boolean: () => _boolean,
  _catch: () => _catch,
  _check: () => _check,
  _cidrv4: () => _cidrv4,
  _cidrv6: () => _cidrv6,
  _coercedBigint: () => _coercedBigint,
  _coercedBoolean: () => _coercedBoolean,
  _coercedDate: () => _coercedDate,
  _coercedNumber: () => _coercedNumber,
  _coercedString: () => _coercedString,
  _cuid: () => _cuid,
  _cuid2: () => _cuid2,
  _custom: () => _custom,
  _date: () => _date,
  _decode: () => _decode,
  _decodeAsync: () => _decodeAsync,
  _default: () => _default,
  _discriminatedUnion: () => _discriminatedUnion,
  _e164: () => _e164,
  _email: () => _email,
  _emoji: () => _emoji2,
  _encode: () => _encode,
  _encodeAsync: () => _encodeAsync,
  _endsWith: () => _endsWith,
  _enum: () => _enum,
  _file: () => _file,
  _float32: () => _float32,
  _float64: () => _float64,
  _gt: () => _gt,
  _gte: () => _gte,
  _guid: () => _guid,
  _includes: () => _includes,
  _int: () => _int,
  _int32: () => _int32,
  _int64: () => _int64,
  _intersection: () => _intersection,
  _ipv4: () => _ipv4,
  _ipv6: () => _ipv6,
  _isoDate: () => _isoDate,
  _isoDateTime: () => _isoDateTime,
  _isoDuration: () => _isoDuration,
  _isoTime: () => _isoTime,
  _jwt: () => _jwt,
  _ksuid: () => _ksuid,
  _lazy: () => _lazy,
  _length: () => _length,
  _literal: () => _literal,
  _lowercase: () => _lowercase,
  _lt: () => _lt,
  _lte: () => _lte,
  _mac: () => _mac,
  _map: () => _map,
  _max: () => _lte,
  _maxLength: () => _maxLength,
  _maxSize: () => _maxSize,
  _mime: () => _mime,
  _min: () => _gte,
  _minLength: () => _minLength,
  _minSize: () => _minSize,
  _multipleOf: () => _multipleOf,
  _nan: () => _nan,
  _nanoid: () => _nanoid,
  _nativeEnum: () => _nativeEnum,
  _negative: () => _negative,
  _never: () => _never,
  _nonnegative: () => _nonnegative,
  _nonoptional: () => _nonoptional,
  _nonpositive: () => _nonpositive,
  _normalize: () => _normalize,
  _null: () => _null2,
  _nullable: () => _nullable,
  _number: () => _number,
  _optional: () => _optional,
  _overwrite: () => _overwrite,
  _parse: () => _parse,
  _parseAsync: () => _parseAsync,
  _pipe: () => _pipe,
  _positive: () => _positive,
  _promise: () => _promise,
  _property: () => _property,
  _readonly: () => _readonly,
  _record: () => _record,
  _refine: () => _refine,
  _regex: () => _regex,
  _safeDecode: () => _safeDecode,
  _safeDecodeAsync: () => _safeDecodeAsync,
  _safeEncode: () => _safeEncode,
  _safeEncodeAsync: () => _safeEncodeAsync,
  _safeParse: () => _safeParse,
  _safeParseAsync: () => _safeParseAsync,
  _set: () => _set,
  _size: () => _size,
  _slugify: () => _slugify,
  _startsWith: () => _startsWith,
  _string: () => _string,
  _stringFormat: () => _stringFormat,
  _stringbool: () => _stringbool,
  _success: () => _success,
  _superRefine: () => _superRefine,
  _symbol: () => _symbol,
  _templateLiteral: () => _templateLiteral,
  _toLowerCase: () => _toLowerCase,
  _toUpperCase: () => _toUpperCase,
  _transform: () => _transform,
  _trim: () => _trim,
  _tuple: () => _tuple,
  _uint32: () => _uint32,
  _uint64: () => _uint64,
  _ulid: () => _ulid,
  _undefined: () => _undefined2,
  _union: () => _union,
  _unknown: () => _unknown,
  _uppercase: () => _uppercase,
  _url: () => _url,
  _uuid: () => _uuid,
  _uuidv4: () => _uuidv4,
  _uuidv6: () => _uuidv6,
  _uuidv7: () => _uuidv7,
  _void: () => _void,
  _xid: () => _xid,
  _xor: () => _xor,
  clone: () => clone,
  config: () => config,
  createStandardJSONSchemaMethod: () => createStandardJSONSchemaMethod,
  createToJSONSchemaMethod: () => createToJSONSchemaMethod,
  decode: () => decode,
  decodeAsync: () => decodeAsync,
  describe: () => describe,
  encode: () => encode,
  encodeAsync: () => encodeAsync,
  extractDefs: () => extractDefs,
  finalize: () => finalize,
  flattenError: () => flattenError,
  formatError: () => formatError,
  globalConfig: () => globalConfig,
  globalRegistry: () => globalRegistry,
  initializeContext: () => initializeContext,
  isValidBase64: () => isValidBase64,
  isValidBase64URL: () => isValidBase64URL,
  isValidJWT: () => isValidJWT,
  locales: () => locales_exports,
  meta: () => meta,
  parse: () => parse,
  parseAsync: () => parseAsync,
  prettifyError: () => prettifyError,
  process: () => process,
  regexes: () => regexes_exports,
  registry: () => registry,
  safeDecode: () => safeDecode,
  safeDecodeAsync: () => safeDecodeAsync,
  safeEncode: () => safeEncode,
  safeEncodeAsync: () => safeEncodeAsync,
  safeParse: () => safeParse,
  safeParseAsync: () => safeParseAsync,
  toDotPath: () => toDotPath,
  toJSONSchema: () => toJSONSchema,
  treeifyError: () => treeifyError,
  util: () => util_exports,
  version: () => version
});

// node_modules/zod/v4/core/core.js
var _a;
var NEVER = /* @__PURE__ */ Object.freeze({
  status: "aborted"
});
// @__NO_SIDE_EFFECTS__
function $constructor(name, initializer3, params) {
  function init(inst, def) {
    if (!inst._zod) {
      Object.defineProperty(inst, "_zod", {
        value: {
          def,
          constr: _,
          traits: /* @__PURE__ */ new Set()
        },
        enumerable: false
      });
    }
    if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer3(inst, def);
    const proto = _.prototype;
    const keys = Object.keys(proto);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;
  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    var _a3;
    const inst = params?.Parent ? new Definition() : this;
    init(inst, def);
    (_a3 = inst._zod).deferred ?? (_a3.deferred = []);
    for (const fn of inst._zod.deferred) {
      fn();
    }
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
var $brand = /* @__PURE__ */ Symbol("zod_brand");
var $ZodAsyncError = class extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
};
var $ZodEncodeError = class extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
};
(_a = globalThis).__zod_globalConfig ?? (_a.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  if (newConfig)
    Object.assign(globalConfig, newConfig);
  return globalConfig;
}

// node_modules/zod/v4/core/util.js
var util_exports = {};
__export(util_exports, {
  BIGINT_FORMAT_RANGES: () => BIGINT_FORMAT_RANGES,
  Class: () => Class,
  NUMBER_FORMAT_RANGES: () => NUMBER_FORMAT_RANGES,
  aborted: () => aborted,
  allowsEval: () => allowsEval,
  assert: () => assert,
  assertEqual: () => assertEqual,
  assertIs: () => assertIs,
  assertNever: () => assertNever,
  assertNotEqual: () => assertNotEqual,
  assignProp: () => assignProp,
  base64ToUint8Array: () => base64ToUint8Array,
  base64urlToUint8Array: () => base64urlToUint8Array,
  cached: () => cached,
  captureStackTrace: () => captureStackTrace,
  cleanEnum: () => cleanEnum,
  cleanRegex: () => cleanRegex,
  clone: () => clone,
  cloneDef: () => cloneDef,
  createTransparentProxy: () => createTransparentProxy,
  defineLazy: () => defineLazy,
  esc: () => esc,
  escapeRegex: () => escapeRegex,
  explicitlyAborted: () => explicitlyAborted,
  extend: () => extend,
  finalizeIssue: () => finalizeIssue,
  floatSafeRemainder: () => floatSafeRemainder,
  getElementAtPath: () => getElementAtPath,
  getEnumValues: () => getEnumValues,
  getLengthableOrigin: () => getLengthableOrigin,
  getParsedType: () => getParsedType,
  getSizableOrigin: () => getSizableOrigin,
  hexToUint8Array: () => hexToUint8Array,
  isObject: () => isObject,
  isPlainObject: () => isPlainObject,
  issue: () => issue,
  joinValues: () => joinValues,
  jsonStringifyReplacer: () => jsonStringifyReplacer,
  merge: () => merge,
  mergeDefs: () => mergeDefs,
  normalizeParams: () => normalizeParams,
  nullish: () => nullish,
  numKeys: () => numKeys,
  objectClone: () => objectClone,
  omit: () => omit,
  optionalKeys: () => optionalKeys,
  parsedType: () => parsedType,
  partial: () => partial,
  pick: () => pick,
  prefixIssues: () => prefixIssues,
  primitiveTypes: () => primitiveTypes,
  promiseAllObject: () => promiseAllObject,
  propertyKeyTypes: () => propertyKeyTypes,
  randomString: () => randomString,
  required: () => required,
  safeExtend: () => safeExtend,
  shallowClone: () => shallowClone,
  slugify: () => slugify,
  stringifyPrimitive: () => stringifyPrimitive,
  uint8ArrayToBase64: () => uint8ArrayToBase64,
  uint8ArrayToBase64url: () => uint8ArrayToBase64url,
  uint8ArrayToHex: () => uint8ArrayToHex,
  unwrapMessage: () => unwrapMessage
});
function assertEqual(val) {
  return val;
}
function assertNotEqual(val) {
  return val;
}
function assertIs(_arg) {
}
function assertNever(_x) {
  throw new Error("Unexpected value in exhaustive check");
}
function assert(_) {
}
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function joinValues(array2, separator = "|") {
  return array2.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}
function cached(getter) {
  const set2 = false;
  return {
    get value() {
      if (!set2) {
        const value = getter();
        Object.defineProperty(this, "value", { value });
        return value;
      }
      throw new Error("cached value already set");
    }
  };
}
function nullish(input) {
  return input === null || input === void 0;
}
function cleanRegex(source) {
  const start2 = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start2, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
var EVALUATING = /* @__PURE__ */ Symbol("evaluating");
function defineLazy(object2, key, getter) {
  let value = void 0;
  Object.defineProperty(object2, key, {
    get() {
      if (value === EVALUATING) {
        return void 0;
      }
      if (value === void 0) {
        value = EVALUATING;
        value = getter();
      }
      return value;
    },
    set(v) {
      Object.defineProperty(object2, key, {
        value: v
        // configurable: true,
      });
    },
    configurable: true
  });
}
function objectClone(obj) {
  return Object.create(Object.getPrototypeOf(obj), Object.getOwnPropertyDescriptors(obj));
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function cloneDef(schema) {
  return mergeDefs(schema._zod.def);
}
function getElementAtPath(obj, path) {
  if (!path)
    return obj;
  return path.reduce((acc, key) => acc?.[key], obj);
}
function promiseAllObject(promisesObj) {
  const keys = Object.keys(promisesObj);
  const promises = keys.map((key) => promisesObj[key]);
  return Promise.all(promises).then((results) => {
    const resolvedObj = {};
    for (let i = 0; i < keys.length; i++) {
      resolvedObj[keys[i]] = results[i];
    }
    return resolvedObj;
  });
}
function randomString(length = 10) {
  const chars = "abcdefghijklmnopqrstuvwxyz";
  let str = "";
  for (let i = 0; i < length; i++) {
    str += chars[Math.floor(Math.random() * chars.length)];
  }
  return str;
}
function esc(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {
};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === void 0)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
function numKeys(data) {
  let keyCount = 0;
  for (const key in data) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      keyCount++;
    }
  }
  return keyCount;
}
var getParsedType = (data) => {
  const t2 = typeof data;
  switch (t2) {
    case "undefined":
      return "undefined";
    case "string":
      return "string";
    case "number":
      return Number.isNaN(data) ? "nan" : "number";
    case "boolean":
      return "boolean";
    case "function":
      return "function";
    case "bigint":
      return "bigint";
    case "symbol":
      return "symbol";
    case "object":
      if (Array.isArray(data)) {
        return "array";
      }
      if (data === null) {
        return "null";
      }
      if (data.then && typeof data.then === "function" && data.catch && typeof data.catch === "function") {
        return "promise";
      }
      if (typeof Map !== "undefined" && data instanceof Map) {
        return "map";
      }
      if (typeof Set !== "undefined" && data instanceof Set) {
        return "set";
      }
      if (typeof Date !== "undefined" && data instanceof Date) {
        return "date";
      }
      if (typeof File !== "undefined" && data instanceof File) {
        return "file";
      }
      return "object";
    default:
      throw new Error(`Unknown data type: ${t2}`);
  }
};
var propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
var primitiveTypes = /* @__PURE__ */ new Set([
  "string",
  "number",
  "bigint",
  "boolean",
  "symbol",
  "undefined"
]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== void 0) {
    if (params?.error !== void 0)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function createTransparentProxy(getter) {
  let target;
  return new Proxy({}, {
    get(_, prop, receiver) {
      target ?? (target = getter());
      return Reflect.get(target, prop, receiver);
    },
    set(_, prop, value, receiver) {
      target ?? (target = getter());
      return Reflect.set(target, prop, value, receiver);
    },
    has(_, prop) {
      target ?? (target = getter());
      return Reflect.has(target, prop);
    },
    deleteProperty(_, prop) {
      target ?? (target = getter());
      return Reflect.deleteProperty(target, prop);
    },
    ownKeys(_) {
      target ?? (target = getter());
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(_, prop) {
      target ?? (target = getter());
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
    defineProperty(_, prop, descriptor) {
      target ?? (target = getter());
      return Reflect.defineProperty(target, prop, descriptor);
    }
  });
}
function stringifyPrimitive(value) {
  if (typeof value === "bigint")
    return value.toString() + "n";
  if (typeof value === "string")
    return `"${value}"`;
  return `${value}`;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin === "optional" && shape[k]._zod.optout === "optional";
  });
}
var NUMBER_FORMAT_RANGES = {
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-34028234663852886e22, 34028234663852886e22],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
};
var BIGINT_FORMAT_RANGES = {
  int64: [/* @__PURE__ */ BigInt("-9223372036854775808"), /* @__PURE__ */ BigInt("9223372036854775807")],
  uint64: [/* @__PURE__ */ BigInt(0), /* @__PURE__ */ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = {};
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        newShape[key] = currDef.shape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = { ...schema._zod.def.shape };
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        delete newShape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function extend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = schema._zod.def.shape;
    for (const key in shape) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function safeExtend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function merge(a, b) {
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const def = mergeDefs(a._zod.def, {
    get shape() {
      const _shape = { ...a._zod.def.shape, ...b._zod.def.shape };
      assignProp(this, "shape", _shape);
      return _shape;
    },
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class2, schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".partial() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in oldShape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = Class2 ? new Class2({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      } else {
        for (const key in oldShape) {
          shape[key] = Class2 ? new Class2({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    },
    checks: []
  });
  return clone(schema, def);
}
function required(Class2, schema, mask) {
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in shape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = new Class2({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      } else {
        for (const key in oldShape) {
          shape[key] = new Class2({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    }
  });
  return clone(schema, def);
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex; i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex; i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a3;
    (_a3 = iss).path ?? (_a3.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function finalizeIssue(iss, ctx, config2) {
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config2.customError?.(iss)) ?? unwrapMessage(config2.localeError?.(iss)) ?? "Invalid input";
  const { inst: _inst, continue: _continue, input: _input, ...rest } = iss;
  rest.path ?? (rest.path = []);
  rest.message = message;
  if (ctx?.reportInput) {
    rest.input = _input;
  }
  return rest;
}
function getSizableOrigin(input) {
  if (input instanceof Set)
    return "set";
  if (input instanceof Map)
    return "map";
  if (input instanceof File)
    return "file";
  return "unknown";
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function parsedType(data) {
  const t2 = typeof data;
  switch (t2) {
    case "number": {
      return Number.isNaN(data) ? "nan" : "number";
    }
    case "object": {
      if (data === null) {
        return "null";
      }
      if (Array.isArray(data)) {
        return "array";
      }
      const obj = data;
      if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) {
        return obj.constructor.name;
      }
    }
  }
  return t2;
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}
function cleanEnum(obj) {
  return Object.entries(obj).filter(([k, _]) => {
    return Number.isNaN(Number.parseInt(k, 10));
  }).map((el2) => el2[1]);
}
function base64ToUint8Array(base643) {
  const binaryString = atob(base643);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}
function uint8ArrayToBase64(bytes) {
  let binaryString = "";
  for (let i = 0; i < bytes.length; i++) {
    binaryString += String.fromCharCode(bytes[i]);
  }
  return btoa(binaryString);
}
function base64urlToUint8Array(base64url3) {
  const base643 = base64url3.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - base643.length % 4) % 4);
  return base64ToUint8Array(base643 + padding);
}
function uint8ArrayToBase64url(bytes) {
  return uint8ArrayToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
function hexToUint8Array(hex3) {
  const cleanHex = hex3.replace(/^0x/, "");
  if (cleanHex.length % 2 !== 0) {
    throw new Error("Invalid hex string length");
  }
  const bytes = new Uint8Array(cleanHex.length / 2);
  for (let i = 0; i < cleanHex.length; i += 2) {
    bytes[i / 2] = Number.parseInt(cleanHex.slice(i, i + 2), 16);
  }
  return bytes;
}
function uint8ArrayToHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}
var Class = class {
  constructor(..._args) {
  }
};

// node_modules/zod/v4/core/errors.js
var initializer = (inst, def) => {
  inst.name = "$ZodError";
  Object.defineProperty(inst, "_zod", {
    value: inst._zod,
    enumerable: false
  });
  Object.defineProperty(inst, "issues", {
    value: def,
    enumerable: false
  });
  inst.message = JSON.stringify(def, jsonStringifyReplacer, 2);
  Object.defineProperty(inst, "toString", {
    value: () => inst.message,
    enumerable: false
  });
};
var $ZodError = $constructor("$ZodError", initializer);
var $ZodRealError = $constructor("$ZodError", initializer, { Parent: Error });
function flattenError(error51, mapper = (issue2) => issue2.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error51.issues) {
    if (sub.path.length > 0) {
      fieldErrors[sub.path[0]] = fieldErrors[sub.path[0]] || [];
      fieldErrors[sub.path[0]].push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error51, mapper = (issue2) => issue2.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error52, path = []) => {
    for (const issue2 of error52.issues) {
      if (issue2.code === "invalid_union" && issue2.errors.length) {
        issue2.errors.map((issues) => processError({ issues }, [...path, ...issue2.path]));
      } else if (issue2.code === "invalid_key") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else if (issue2.code === "invalid_element") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else {
        const fullpath = [...path, ...issue2.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue2));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el2 = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (!terminal) {
              curr[el2] = curr[el2] || { _errors: [] };
            } else {
              curr[el2] = curr[el2] || { _errors: [] };
              curr[el2]._errors.push(mapper(issue2));
            }
            curr = curr[el2];
            i++;
          }
        }
      }
    }
  };
  processError(error51);
  return fieldErrors;
}
function treeifyError(error51, mapper = (issue2) => issue2.message) {
  const result = { errors: [] };
  const processError = (error52, path = []) => {
    var _a3, _b;
    for (const issue2 of error52.issues) {
      if (issue2.code === "invalid_union" && issue2.errors.length) {
        issue2.errors.map((issues) => processError({ issues }, [...path, ...issue2.path]));
      } else if (issue2.code === "invalid_key") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else if (issue2.code === "invalid_element") {
        processError({ issues: issue2.issues }, [...path, ...issue2.path]);
      } else {
        const fullpath = [...path, ...issue2.path];
        if (fullpath.length === 0) {
          result.errors.push(mapper(issue2));
          continue;
        }
        let curr = result;
        let i = 0;
        while (i < fullpath.length) {
          const el2 = fullpath[i];
          const terminal = i === fullpath.length - 1;
          if (typeof el2 === "string") {
            curr.properties ?? (curr.properties = {});
            (_a3 = curr.properties)[el2] ?? (_a3[el2] = { errors: [] });
            curr = curr.properties[el2];
          } else {
            curr.items ?? (curr.items = []);
            (_b = curr.items)[el2] ?? (_b[el2] = { errors: [] });
            curr = curr.items[el2];
          }
          if (terminal) {
            curr.errors.push(mapper(issue2));
          }
          i++;
        }
      }
    }
  };
  processError(error51);
  return result;
}
function toDotPath(_path) {
  const segs = [];
  const path = _path.map((seg) => typeof seg === "object" ? seg.key : seg);
  for (const seg of path) {
    if (typeof seg === "number")
      segs.push(`[${seg}]`);
    else if (typeof seg === "symbol")
      segs.push(`[${JSON.stringify(String(seg))}]`);
    else if (/[^\w$]/.test(seg))
      segs.push(`[${JSON.stringify(seg)}]`);
    else {
      if (segs.length)
        segs.push(".");
      segs.push(seg);
    }
  }
  return segs.join("");
}
function prettifyError(error51) {
  const lines = [];
  const issues = [...error51.issues].sort((a, b) => (a.path ?? []).length - (b.path ?? []).length);
  for (const issue2 of issues) {
    lines.push(`✖ ${issue2.message}`);
    if (issue2.path?.length)
      lines.push(`  → at ${toDotPath(issue2.path)}`);
  }
  return lines.join("\n");
}

// node_modules/zod/v4/core/parse.js
var _parse = (_Err) => (schema, value, _ctx, _params) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError();
  }
  if (result.issues.length) {
    const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, _params?.callee);
    throw e;
  }
  return result.value;
};
var parse = /* @__PURE__ */ _parse($ZodRealError);
var _parseAsync = (_Err) => async (schema, value, _ctx, params) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  if (result.issues.length) {
    const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, params?.callee);
    throw e;
  }
  return result.value;
};
var parseAsync = /* @__PURE__ */ _parseAsync($ZodRealError);
var _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError();
  }
  return result.issues.length ? {
    success: false,
    error: new (_Err ?? $ZodError)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
var safeParse = /* @__PURE__ */ _safeParse($ZodRealError);
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? {
    success: false,
    error: new _Err(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
var safeParseAsync = /* @__PURE__ */ _safeParseAsync($ZodRealError);
var _encode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parse(_Err)(schema, value, ctx);
};
var encode = /* @__PURE__ */ _encode($ZodRealError);
var _decode = (_Err) => (schema, value, _ctx) => {
  return _parse(_Err)(schema, value, _ctx);
};
var decode = /* @__PURE__ */ _decode($ZodRealError);
var _encodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parseAsync(_Err)(schema, value, ctx);
};
var encodeAsync = /* @__PURE__ */ _encodeAsync($ZodRealError);
var _decodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _parseAsync(_Err)(schema, value, _ctx);
};
var decodeAsync = /* @__PURE__ */ _decodeAsync($ZodRealError);
var _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
var safeEncode = /* @__PURE__ */ _safeEncode($ZodRealError);
var _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
var safeDecode = /* @__PURE__ */ _safeDecode($ZodRealError);
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync($ZodRealError);
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync($ZodRealError);

// node_modules/zod/v4/core/regexes.js
var regexes_exports = {};
__export(regexes_exports, {
  base64: () => base64,
  base64url: () => base64url,
  bigint: () => bigint,
  boolean: () => boolean,
  browserEmail: () => browserEmail,
  cidrv4: () => cidrv4,
  cidrv6: () => cidrv6,
  cuid: () => cuid,
  cuid2: () => cuid2,
  date: () => date,
  datetime: () => datetime,
  domain: () => domain,
  duration: () => duration,
  e164: () => e164,
  email: () => email,
  emoji: () => emoji,
  extendedDuration: () => extendedDuration,
  guid: () => guid,
  hex: () => hex,
  hostname: () => hostname,
  html5Email: () => html5Email,
  httpProtocol: () => httpProtocol,
  idnEmail: () => idnEmail,
  integer: () => integer,
  ipv4: () => ipv4,
  ipv6: () => ipv6,
  ksuid: () => ksuid,
  lowercase: () => lowercase,
  mac: () => mac,
  md5_base64: () => md5_base64,
  md5_base64url: () => md5_base64url,
  md5_hex: () => md5_hex,
  nanoid: () => nanoid,
  null: () => _null,
  number: () => number,
  rfc5322Email: () => rfc5322Email,
  sha1_base64: () => sha1_base64,
  sha1_base64url: () => sha1_base64url,
  sha1_hex: () => sha1_hex,
  sha256_base64: () => sha256_base64,
  sha256_base64url: () => sha256_base64url,
  sha256_hex: () => sha256_hex,
  sha384_base64: () => sha384_base64,
  sha384_base64url: () => sha384_base64url,
  sha384_hex: () => sha384_hex,
  sha512_base64: () => sha512_base64,
  sha512_base64url: () => sha512_base64url,
  sha512_hex: () => sha512_hex,
  string: () => string,
  time: () => time,
  ulid: () => ulid,
  undefined: () => _undefined,
  unicodeEmail: () => unicodeEmail,
  uppercase: () => uppercase,
  uuid: () => uuid,
  uuid4: () => uuid4,
  uuid6: () => uuid6,
  uuid7: () => uuid7,
  xid: () => xid
});
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
var extendedDuration = /^[-+]?P(?!$)(?:(?:[-+]?\d+Y)|(?:[-+]?\d+[.,]\d+Y$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:(?:[-+]?\d+W)|(?:[-+]?\d+[.,]\d+W$))?(?:(?:[-+]?\d+D)|(?:[-+]?\d+[.,]\d+D$))?(?:T(?=[\d+-])(?:(?:[-+]?\d+H)|(?:[-+]?\d+[.,]\d+H$))?(?:(?:[-+]?\d+M)|(?:[-+]?\d+[.,]\d+M$))?(?:[-+]?\d+(?:[.,]\d+)?S)?)??$/;
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
var uuid = (version2) => {
  if (!version2)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version2}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
var uuid4 = /* @__PURE__ */ uuid(4);
var uuid6 = /* @__PURE__ */ uuid(6);
var uuid7 = /* @__PURE__ */ uuid(7);
var email = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var html5Email = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
var rfc5322Email = /^(([^<>()\[\]\\.,;:\s@"]+(\.[^<>()\[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;
var unicodeEmail = /^[^\s@"]{1,64}@[^\s@]{1,255}$/u;
var idnEmail = unicodeEmail;
var browserEmail = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
var _emoji = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
function emoji() {
  return new RegExp(_emoji, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var mac = (delimiter) => {
  const escapedDelim = escapeRegex(delimiter ?? ":");
  return new RegExp(`^(?:[0-9A-F]{2}${escapedDelim}){5}[0-9A-F]{2}$|^(?:[0-9a-f]{2}${escapedDelim}){5}[0-9a-f]{2}$`);
};
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|::|([0-9a-fA-F]{1,4})?::([0-9a-fA-F]{1,4}:?){0,6})\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^[A-Za-z0-9_-]*$/;
var hostname = /^(?=.{1,253}\.?$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[-0-9a-zA-Z]{0,61}[0-9a-zA-Z])?)*\.?$/;
var domain = /^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
var date = /* @__PURE__ */ new RegExp(`^${dateSource}$`);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
  const time3 = timeSource({ precision: args.precision });
  const opts = ["Z"];
  if (args.local)
    opts.push("");
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const timeRegex = `${time3}(?:${opts.join("|")})`;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var string = (params) => {
  const regex = params ? `[\\s\\S]{${params?.minimum ?? 0},${params?.maximum ?? ""}}` : `[\\s\\S]*`;
  return new RegExp(`^${regex}$`);
};
var bigint = /^-?\d+n?$/;
var integer = /^-?\d+$/;
var number = /^-?\d+(?:\.\d+)?$/;
var boolean = /^(?:true|false)$/i;
var _null = /^null$/i;
var _undefined = /^undefined$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;
var hex = /^[0-9a-fA-F]*$/;
function fixedBase64(bodyLength, padding) {
  return new RegExp(`^[A-Za-z0-9+/]{${bodyLength}}${padding}$`);
}
function fixedBase64url(length) {
  return new RegExp(`^[A-Za-z0-9_-]{${length}}$`);
}
var md5_hex = /^[0-9a-fA-F]{32}$/;
var md5_base64 = /* @__PURE__ */ fixedBase64(22, "==");
var md5_base64url = /* @__PURE__ */ fixedBase64url(22);
var sha1_hex = /^[0-9a-fA-F]{40}$/;
var sha1_base64 = /* @__PURE__ */ fixedBase64(27, "=");
var sha1_base64url = /* @__PURE__ */ fixedBase64url(27);
var sha256_hex = /^[0-9a-fA-F]{64}$/;
var sha256_base64 = /* @__PURE__ */ fixedBase64(43, "=");
var sha256_base64url = /* @__PURE__ */ fixedBase64url(43);
var sha384_hex = /^[0-9a-fA-F]{96}$/;
var sha384_base64 = /* @__PURE__ */ fixedBase64(64, "");
var sha384_base64url = /* @__PURE__ */ fixedBase64url(64);
var sha512_hex = /^[0-9a-fA-F]{128}$/;
var sha512_base64 = /* @__PURE__ */ fixedBase64(86, "==");
var sha512_base64url = /* @__PURE__ */ fixedBase64url(86);

// node_modules/zod/v4/core/checks.js
var $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a3;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a3 = inst._zod).onattach ?? (_a3.onattach = []);
});
var numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
var $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    const curr = (def.inclusive ? bag.maximum : bag.exclusiveMaximum) ?? Number.POSITIVE_INFINITY;
    if (def.value < curr) {
      if (def.inclusive)
        bag.maximum = def.value;
      else
        bag.exclusiveMaximum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    const curr = (def.inclusive ? bag.minimum : bag.exclusiveMinimum) ?? Number.NEGATIVE_INFINITY;
    if (def.value > curr) {
      if (def.inclusive)
        bag.minimum = def.value;
      else
        bag.exclusiveMinimum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst2) => {
    var _a3;
    (_a3 = inst2._zod.bag).multipleOf ?? (_a3.multipleOf = def.value);
  });
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.format = def.format;
    bag.minimum = minimum;
    bag.maximum = maximum;
    if (isInt)
      bag.pattern = integer;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckBigIntFormat = /* @__PURE__ */ $constructor("$ZodCheckBigIntFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  const [minimum, maximum] = BIGINT_FORMAT_RANGES[def.format];
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.format = def.format;
    bag.minimum = minimum;
    bag.maximum = maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (input < minimum) {
      payload.issues.push({
        origin: "bigint",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "bigint",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckMaxSize = /* @__PURE__ */ $constructor("$ZodCheckMaxSize", (inst, def) => {
  var _a3;
  $ZodCheck.init(inst, def);
  (_a3 = inst._zod.def).when ?? (_a3.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.size !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.maximum ?? Number.POSITIVE_INFINITY;
    if (def.maximum < curr)
      inst2._zod.bag.maximum = def.maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const size = input.size;
    if (size <= def.maximum)
      return;
    payload.issues.push({
      origin: getSizableOrigin(input),
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinSize = /* @__PURE__ */ $constructor("$ZodCheckMinSize", (inst, def) => {
  var _a3;
  $ZodCheck.init(inst, def);
  (_a3 = inst._zod.def).when ?? (_a3.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.size !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.minimum ?? Number.NEGATIVE_INFINITY;
    if (def.minimum > curr)
      inst2._zod.bag.minimum = def.minimum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const size = input.size;
    if (size >= def.minimum)
      return;
    payload.issues.push({
      origin: getSizableOrigin(input),
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckSizeEquals = /* @__PURE__ */ $constructor("$ZodCheckSizeEquals", (inst, def) => {
  var _a3;
  $ZodCheck.init(inst, def);
  (_a3 = inst._zod.def).when ?? (_a3.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.size !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.minimum = def.size;
    bag.maximum = def.size;
    bag.size = def.size;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const size = input.size;
    if (size === def.size)
      return;
    const tooBig = size > def.size;
    payload.issues.push({
      origin: getSizableOrigin(input),
      ...tooBig ? { code: "too_big", maximum: def.size } : { code: "too_small", minimum: def.size },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a3;
  $ZodCheck.init(inst, def);
  (_a3 = inst._zod.def).when ?? (_a3.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.maximum ?? Number.POSITIVE_INFINITY;
    if (def.maximum < curr)
      inst2._zod.bag.maximum = def.maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a3;
  $ZodCheck.init(inst, def);
  (_a3 = inst._zod.def).when ?? (_a3.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const curr = inst2._zod.bag.minimum ?? Number.NEGATIVE_INFINITY;
    if (def.minimum > curr)
      inst2._zod.bag.minimum = def.minimum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a3;
  $ZodCheck.init(inst, def);
  (_a3 = inst._zod.def).when ?? (_a3.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== void 0;
  });
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.minimum = def.length;
    bag.maximum = def.length;
    bag.length = def.length;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a3, _b;
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.format = def.format;
    if (def.pattern) {
      bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
      bag.patterns.add(def.pattern);
    }
  });
  if (def.pattern)
    (_a3 = inst._zod).check ?? (_a3.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {
    });
});
var $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position}}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst2) => {
    const bag = inst2._zod.bag;
    bag.patterns ?? (bag.patterns = /* @__PURE__ */ new Set());
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
function handleCheckPropertyResult(result, payload, property) {
  if (result.issues.length) {
    payload.issues.push(...prefixIssues(property, result.issues));
  }
}
var $ZodCheckProperty = /* @__PURE__ */ $constructor("$ZodCheckProperty", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    const result = def.schema._zod.run({
      value: payload.value[def.property],
      issues: []
    }, {});
    if (result instanceof Promise) {
      return result.then((result2) => handleCheckPropertyResult(result2, payload, def.property));
    }
    handleCheckPropertyResult(result, payload, def.property);
    return;
  };
});
var $ZodCheckMimeType = /* @__PURE__ */ $constructor("$ZodCheckMimeType", (inst, def) => {
  $ZodCheck.init(inst, def);
  const mimeSet = new Set(def.mime);
  inst._zod.onattach.push((inst2) => {
    inst2._zod.bag.mime = def.mime;
  });
  inst._zod.check = (payload) => {
    if (mimeSet.has(payload.value.type))
      return;
    payload.issues.push({
      code: "invalid_value",
      values: def.mime,
      input: payload.value.type,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});

// node_modules/zod/v4/core/doc.js
var Doc = class {
  constructor(args = []) {
    this.content = [];
    this.indent = 0;
    if (this)
      this.args = args;
  }
  indented(fn) {
    this.indent += 1;
    fn(this);
    this.indent -= 1;
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split("\n").filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const args = this?.args;
    const content = this?.content ?? [``];
    const lines = [...content.map((x) => `  ${x}`)];
    return new F(...args, lines.join("\n"));
  }
};

// node_modules/zod/v4/core/versions.js
var version = {
  major: 4,
  minor: 4,
  patch: 3
};

// node_modules/zod/v4/core/schemas.js
var $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a3;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const checks = [...inst._zod.def.checks ?? []];
  if (inst._zod.traits.has("$ZodCheck")) {
    checks.unshift(inst);
  }
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a3 = inst._zod).deferred ?? (_a3.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks2, ctx) => {
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks2) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError();
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError();
        return checkResult.then((checkResult2) => inst._zod.parse(checkResult2, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary2) => {
            return handleCanaryResult(canary2, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError();
        return result.then((result2) => runChecks(result2, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
  defineLazy(inst, "~standard", () => ({
    validate: (value) => {
      try {
        const r = safeParse(inst, value);
        return r.success ? { value: r.data } : { issues: r.error?.issues };
      } catch (_) {
        return safeParseAsync(inst, value).then((r) => r.success ? { value: r.data } : { issues: r.error?.issues });
      }
    },
    vendor: "zod",
    version: 1
  }));
});
var $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = [...inst?._zod.bag?.patterns ?? []].pop() ?? string(inst._zod.bag);
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_2) {
      }
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
var $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
var $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === void 0)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid(v));
  } else
    def.pattern ?? (def.pattern = uuid());
  $ZodStringFormat.init(inst, def);
});
var $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
var $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      if (!def.normalize && def.protocol?.source === httpProtocol.source) {
        if (!/^https?:\/\//i.test(trimmed)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid URL format",
            input: payload.value,
            inst,
            continue: !def.abort
          });
          return;
        }
      }
      const url2 = new URL(trimmed);
      if (def.hostname) {
        def.hostname.lastIndex = 0;
        if (!def.hostname.test(url2.hostname)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid hostname",
            pattern: def.hostname.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.protocol) {
        def.protocol.lastIndex = 0;
        if (!def.protocol.test(url2.protocol.endsWith(":") ? url2.protocol.slice(0, -1) : url2.protocol)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid protocol",
            pattern: def.protocol.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.normalize) {
        payload.value = url2.href;
      } else {
        payload.value = trimmed;
      }
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  def.pattern ?? (def.pattern = nanoid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
var $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
var $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date);
  $ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration);
  $ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv4`;
});
var $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv6`;
  inst._zod.check = (payload) => {
    try {
      new URL(`http://[${payload.value}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodMAC = /* @__PURE__ */ $constructor("$ZodMAC", (inst, def) => {
  def.pattern ?? (def.pattern = mac(def.delimiter));
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `mac`;
});
var $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
var $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    const parts = payload.value.split("/");
    try {
      if (parts.length !== 2)
        throw new Error();
      const [address, prefix] = parts;
      if (!prefix)
        throw new Error();
      const prefixNum = Number(prefix);
      if (`${prefixNum}` !== prefix)
        throw new Error();
      if (prefixNum < 0 || prefixNum > 128)
        throw new Error();
      new URL(`http://[${address}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
var $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64";
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
function isValidBase64URL(data) {
  if (!base64url.test(data))
    return false;
  const base643 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base643.padEnd(Math.ceil(base643.length / 4) * 4, "=");
  return isValidBase64(padded);
}
var $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64url);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64url";
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
var $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCustomStringFormat = /* @__PURE__ */ $constructor("$ZodCustomStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (def.fn(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: def.format,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = inst._zod.bag.pattern ?? number;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {
      }
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? "Infinity" : void 0 : void 0;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
var $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
var $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {
      }
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodBigInt = /* @__PURE__ */ $constructor("$ZodBigInt", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = bigint;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = BigInt(payload.value);
      } catch (_) {
      }
    if (typeof payload.value === "bigint")
      return payload;
    payload.issues.push({
      expected: "bigint",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodBigIntFormat = /* @__PURE__ */ $constructor("$ZodBigIntFormat", (inst, def) => {
  $ZodCheckBigIntFormat.init(inst, def);
  $ZodBigInt.init(inst, def);
});
var $ZodSymbol = /* @__PURE__ */ $constructor("$ZodSymbol", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (typeof input === "symbol")
      return payload;
    payload.issues.push({
      expected: "symbol",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodUndefined = /* @__PURE__ */ $constructor("$ZodUndefined", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = _undefined;
  inst._zod.values = /* @__PURE__ */ new Set([void 0]);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (typeof input === "undefined")
      return payload;
    payload.issues.push({
      expected: "undefined",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodNull = /* @__PURE__ */ $constructor("$ZodNull", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = _null;
  inst._zod.values = /* @__PURE__ */ new Set([null]);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (input === null)
      return payload;
    payload.issues.push({
      expected: "null",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodAny = /* @__PURE__ */ $constructor("$ZodAny", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodVoid = /* @__PURE__ */ $constructor("$ZodVoid", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (typeof input === "undefined")
      return payload;
    payload.issues.push({
      expected: "void",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodDate = /* @__PURE__ */ $constructor("$ZodDate", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce) {
      try {
        payload.value = new Date(payload.value);
      } catch (_err) {
      }
    }
    const input = payload.value;
    const isDate = input instanceof Date;
    const isValidDate = isDate && !Number.isNaN(input.getTime());
    if (isValidDate)
      return payload;
    payload.issues.push({
      expected: "date",
      code: "invalid_type",
      input,
      ...isDate ? { received: "Invalid Date" } : {},
      inst
    });
    return payload;
  };
});
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
var $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = Array(input.length);
    const proms = [];
    for (let i = 0; i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result2) => handleArrayResult(result2, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
function handlePropertyResult(result, final, key, input, isOptionalIn, isOptionalOut) {
  const isPresent = key in input;
  if (result.issues.length) {
    if (isOptionalIn && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && !isOptionalIn) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: void 0,
        path: [key]
      });
    }
    return;
  }
  if (result.value === void 0) {
    if (isPresent) {
      final.value[key] = void 0;
    }
  } else {
    final.value[key] = result.value;
  }
}
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  for (const k of keys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${k}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    keys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx, def, inst) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t2 = _catchall.def.type;
  const isOptionalIn = _catchall.optin === "optional";
  const isOptionalOut = _catchall.optout === "optional";
  for (const key in input) {
    if (key === "__proto__")
      continue;
    if (keySet.has(key))
      continue;
    if (t2 === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx);
    if (r instanceof Promise) {
      proms.push(r.then((r2) => handlePropertyResult(r2, payload, key, input, isOptionalIn, isOptionalOut)));
    } else {
      handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
var $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  if (!desc?.get) {
    const sh = def.shape;
    Object.defineProperty(def, "shape", {
      get: () => {
        const newSh = { ...sh };
        Object.defineProperty(def, "shape", {
          value: newSh
        });
        return newSh;
      }
    });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazy(inst._zod, "propValues", () => {
    const shape = def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        propValues[key] ?? (propValues[key] = /* @__PURE__ */ new Set());
        for (const v of field.values)
          propValues[key].add(v);
      }
    }
    return propValues;
  });
  const isObject2 = isObject;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = {};
    const proms = [];
    const shape = value.shape;
    for (const key of value.keys) {
      const el2 = shape[key];
      const isOptionalIn = el2._zod.optin === "optional";
      const isOptionalOut = el2._zod.optout === "optional";
      const r = el2._zod.run({ value: input[key], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((r2) => handlePropertyResult(r2, payload, key, input, isOptionalIn, isOptionalOut)));
      } else {
        handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx, _normalized.value, inst);
  };
});
var $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const generateFastpass = (shape) => {
    const doc = new Doc(["shape", "payload", "ctx"]);
    const normalized = _normalized.value;
    const parseStr = (key) => {
      const k = esc(key);
      return `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    };
    doc.write(`const input = payload.value;`);
    const ids = /* @__PURE__ */ Object.create(null);
    let counter = 0;
    for (const key of normalized.keys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(`const newResult = {};`);
    for (const key of normalized.keys) {
      const id = ids[key];
      const k = esc(key);
      const schema = shape[key];
      const isOptionalIn = schema?._zod?.optin === "optional";
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(key)};`);
      if (isOptionalIn && isOptionalOut) {
        doc.write(`
        if (${id}.issues.length) {
          if (${k} in input) {
            payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
              ...iss,
              path: iss.path ? [${k}, ...iss.path] : [${k}]
            })));
          }
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${k} in input;
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
        }

        if (${id}_present) {
          if (${id}.value === undefined) {
            newResult[${k}] = undefined;
          } else {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    const fn = doc.compile();
    return (payload, ctx) => fn(shape, payload, ctx);
  };
  let fastpass;
  const isObject2 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval2 = allowsEval;
  const fastEnabled = jit && allowsEval2.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx, value, inst);
    }
    return superParse(payload, ctx);
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
var $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.options.some((o) => o._zod.optin === "optional") ? "optional" : void 0);
  defineLazy(inst._zod, "optout", () => def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
  defineLazy(inst._zod, "values", () => {
    if (def.options.every((o) => o._zod.values)) {
      return new Set(def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return void 0;
  });
  defineLazy(inst._zod, "pattern", () => {
    if (def.options.every((o) => o._zod.pattern)) {
      const patterns = def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return void 0;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results2) => {
      return handleUnionResults(results2, payload, inst, ctx);
    });
  };
});
function handleExclusiveUnionResults(results, final, inst, ctx) {
  const successes = results.filter((r) => r.issues.length === 0);
  if (successes.length === 1) {
    final.value = successes[0].value;
    return final;
  }
  if (successes.length === 0) {
    final.issues.push({
      code: "invalid_union",
      input: final.value,
      inst,
      errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
    });
  } else {
    final.issues.push({
      code: "invalid_union",
      input: final.value,
      inst,
      errors: [],
      inclusive: false
    });
  }
  return final;
}
var $ZodXor = /* @__PURE__ */ $constructor("$ZodXor", (inst, def) => {
  $ZodUnion.init(inst, def);
  def.inclusive = false;
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        results.push(result);
      }
    }
    if (!async)
      return handleExclusiveUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results2) => {
      return handleExclusiveUnionResults(results2, payload, inst, ctx);
    });
  };
});
var $ZodDiscriminatedUnion = /* @__PURE__ */ $constructor("$ZodDiscriminatedUnion", (inst, def) => {
  def.inclusive = false;
  $ZodUnion.init(inst, def);
  const _super = inst._zod.parse;
  defineLazy(inst._zod, "propValues", () => {
    const propValues = {};
    for (const option of def.options) {
      const pv = option._zod.propValues;
      if (!pv || Object.keys(pv).length === 0)
        throw new Error(`Invalid discriminated union option at index "${def.options.indexOf(option)}"`);
      for (const [k, v] of Object.entries(pv)) {
        if (!propValues[k])
          propValues[k] = /* @__PURE__ */ new Set();
        for (const val of v) {
          propValues[k].add(val);
        }
      }
    }
    return propValues;
  });
  const disc = cached(() => {
    const opts = def.options;
    const map2 = /* @__PURE__ */ new Map();
    for (const o of opts) {
      const values = o._zod.propValues?.[def.discriminator];
      if (!values || values.size === 0)
        throw new Error(`Invalid discriminated union option at index "${def.options.indexOf(o)}"`);
      for (const v of values) {
        if (map2.has(v)) {
          throw new Error(`Duplicate discriminator value "${String(v)}"`);
        }
        map2.set(v, o);
      }
    }
    return map2;
  });
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isObject(input)) {
      payload.issues.push({
        code: "invalid_type",
        expected: "object",
        input,
        inst
      });
      return payload;
    }
    const opt = disc.value.get(input?.[def.discriminator]);
    if (opt) {
      return opt._zod.run(payload, ctx);
    }
    if (def.unionFallback || ctx.direction === "backward") {
      return _super(payload, ctx);
    }
    payload.issues.push({
      code: "invalid_union",
      errors: [],
      note: "No matching discriminator",
      discriminator: def.discriminator,
      options: Array.from(disc.value.keys()),
      input,
      path: [def.discriminator],
      inst
    });
    return payload;
  };
});
var $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left2, right2]) => {
        return handleIntersectionResults(payload, left2, right2);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0; index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = /* @__PURE__ */ new Map();
  let unrecIssue;
  for (const iss of left.issues) {
    if (iss.code === "unrecognized_keys") {
      unrecIssue ?? (unrecIssue = iss);
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).l = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  for (const iss of right.issues) {
    if (iss.code === "unrecognized_keys") {
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).r = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length && unrecIssue) {
    result.issues.push({ ...unrecIssue, keys: bothKeys });
  }
  if (aborted(result))
    return result;
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
var $ZodTuple = /* @__PURE__ */ $constructor("$ZodTuple", (inst, def) => {
  $ZodType.init(inst, def);
  const items = def.items;
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        input,
        inst,
        expected: "tuple",
        code: "invalid_type"
      });
      return payload;
    }
    payload.value = [];
    const proms = [];
    const optinStart = getTupleOptStart(items, "optin");
    const optoutStart = getTupleOptStart(items, "optout");
    if (!def.rest) {
      if (input.length < optinStart) {
        payload.issues.push({
          code: "too_small",
          minimum: optinStart,
          inclusive: true,
          input,
          inst,
          origin: "array"
        });
        return payload;
      }
      if (input.length > items.length) {
        payload.issues.push({
          code: "too_big",
          maximum: items.length,
          inclusive: true,
          input,
          inst,
          origin: "array"
        });
      }
    }
    const itemResults = new Array(items.length);
    for (let i = 0; i < items.length; i++) {
      const r = items[i]._zod.run({ value: input[i], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((rr) => {
          itemResults[i] = rr;
        }));
      } else {
        itemResults[i] = r;
      }
    }
    if (def.rest) {
      let i = items.length - 1;
      const rest = input.slice(items.length);
      for (const el2 of rest) {
        i++;
        const result = def.rest._zod.run({ value: el2, issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((r) => handleTupleResult(r, payload, i)));
        } else {
          handleTupleResult(result, payload, i);
        }
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => handleTupleResults(itemResults, payload, items, input, optoutStart));
    }
    return handleTupleResults(itemResults, payload, items, input, optoutStart);
  };
});
function getTupleOptStart(items, key) {
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i]._zod[key] !== "optional")
      return i + 1;
  }
  return 0;
}
function handleTupleResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
function handleTupleResults(itemResults, final, items, input, optoutStart) {
  for (let i = 0; i < items.length; i++) {
    const r = itemResults[i];
    const isPresent = i < input.length;
    if (r.issues.length) {
      if (!isPresent && i >= optoutStart) {
        final.value.length = i;
        break;
      }
      final.issues.push(...prefixIssues(i, r.issues));
    }
    final.value[i] = r.value;
  }
  for (let i = final.value.length - 1; i >= input.length; i--) {
    if (items[i]._zod.optout === "optional" && final.value[i] === void 0) {
      final.value.length = i;
    } else {
      break;
    }
  }
  return final;
}
var $ZodRecord = /* @__PURE__ */ $constructor("$ZodRecord", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isPlainObject(input)) {
      payload.issues.push({
        expected: "record",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    const values = def.keyType._zod.values;
    if (values) {
      payload.value = {};
      const recordKeys = /* @__PURE__ */ new Set();
      for (const key of values) {
        if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
          recordKeys.add(typeof key === "number" ? key.toString() : key);
          const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
          if (keyResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (keyResult.issues.length) {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
            continue;
          }
          const outKey = keyResult.value;
          const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
          if (result instanceof Promise) {
            proms.push(result.then((result2) => {
              if (result2.issues.length) {
                payload.issues.push(...prefixIssues(key, result2.issues));
              }
              payload.value[outKey] = result2.value;
            }));
          } else {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }
        }
      }
      let unrecognized;
      for (const key in input) {
        if (!recordKeys.has(key)) {
          unrecognized = unrecognized ?? [];
          unrecognized.push(key);
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized
        });
      }
    } else {
      payload.value = {};
      for (const key of Reflect.ownKeys(input)) {
        if (key === "__proto__")
          continue;
        if (!Object.prototype.propertyIsEnumerable.call(input, key))
          continue;
        let keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
        if (keyResult instanceof Promise) {
          throw new Error("Async schemas not supported in object keys currently");
        }
        const checkNumericKey = typeof key === "string" && number.test(key) && keyResult.issues.length;
        if (checkNumericKey) {
          const retryResult = def.keyType._zod.run({ value: Number(key), issues: [] }, ctx);
          if (retryResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (retryResult.issues.length === 0) {
            keyResult = retryResult;
          }
        }
        if (keyResult.issues.length) {
          if (def.mode === "loose") {
            payload.value[key] = input[key];
          } else {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
          }
          continue;
        }
        const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((result2) => {
            if (result2.issues.length) {
              payload.issues.push(...prefixIssues(key, result2.issues));
            }
            payload.value[keyResult.value] = result2.value;
          }));
        } else {
          if (result.issues.length) {
            payload.issues.push(...prefixIssues(key, result.issues));
          }
          payload.value[keyResult.value] = result.value;
        }
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
var $ZodMap = /* @__PURE__ */ $constructor("$ZodMap", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!(input instanceof Map)) {
      payload.issues.push({
        expected: "map",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    payload.value = /* @__PURE__ */ new Map();
    for (const [key, value] of input) {
      const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
      const valueResult = def.valueType._zod.run({ value, issues: [] }, ctx);
      if (keyResult instanceof Promise || valueResult instanceof Promise) {
        proms.push(Promise.all([keyResult, valueResult]).then(([keyResult2, valueResult2]) => {
          handleMapResult(keyResult2, valueResult2, payload, key, input, inst, ctx);
        }));
      } else {
        handleMapResult(keyResult, valueResult, payload, key, input, inst, ctx);
      }
    }
    if (proms.length)
      return Promise.all(proms).then(() => payload);
    return payload;
  };
});
function handleMapResult(keyResult, valueResult, final, key, input, inst, ctx) {
  if (keyResult.issues.length) {
    if (propertyKeyTypes.has(typeof key)) {
      final.issues.push(...prefixIssues(key, keyResult.issues));
    } else {
      final.issues.push({
        code: "invalid_key",
        origin: "map",
        input,
        inst,
        issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config()))
      });
    }
  }
  if (valueResult.issues.length) {
    if (propertyKeyTypes.has(typeof key)) {
      final.issues.push(...prefixIssues(key, valueResult.issues));
    } else {
      final.issues.push({
        origin: "map",
        code: "invalid_element",
        input,
        inst,
        key,
        issues: valueResult.issues.map((iss) => finalizeIssue(iss, ctx, config()))
      });
    }
  }
  final.value.set(keyResult.value, valueResult.value);
}
var $ZodSet = /* @__PURE__ */ $constructor("$ZodSet", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!(input instanceof Set)) {
      payload.issues.push({
        input,
        inst,
        expected: "set",
        code: "invalid_type"
      });
      return payload;
    }
    const proms = [];
    payload.value = /* @__PURE__ */ new Set();
    for (const item of input) {
      const result = def.valueType._zod.run({ value: item, issues: [] }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result2) => handleSetResult(result2, payload)));
      } else
        handleSetResult(result, payload);
    }
    if (proms.length)
      return Promise.all(proms).then(() => payload);
    return payload;
  };
});
function handleSetResult(result, final) {
  if (result.issues.length) {
    final.issues.push(...result.issues);
  }
  final.value.add(result.value);
}
var $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  inst._zod.pattern = new RegExp(`^(${values.filter((k) => propertyKeyTypes.has(typeof k)).map((o) => typeof o === "string" ? escapeRegex(o) : o.toString()).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodLiteral = /* @__PURE__ */ $constructor("$ZodLiteral", (inst, def) => {
  $ZodType.init(inst, def);
  if (def.values.length === 0) {
    throw new Error("Cannot create literal schema with no valid values");
  }
  const values = new Set(def.values);
  inst._zod.values = values;
  inst._zod.pattern = new RegExp(`^(${def.values.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (values.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values: def.values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodFile = /* @__PURE__ */ $constructor("$ZodFile", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (input instanceof File)
      return payload;
    payload.issues.push({
      expected: "file",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output2) => {
        payload.value = output2;
        payload.fallback = true;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError();
    }
    payload.value = _out;
    payload.fallback = true;
    return payload;
  };
});
function handleOptionalResult(result, input) {
  if (input === void 0 && (result.issues.length || result.fallback)) {
    return { issues: [], value: void 0 };
  }
  return result;
}
var $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.optout = "optional";
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? /* @__PURE__ */ new Set([...def.innerType._zod.values, void 0]) : void 0;
  });
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
  });
  inst._zod.parse = (payload, ctx) => {
    if (def.innerType._zod.optin === "optional") {
      const input = payload.value;
      const result = def.innerType._zod.run(payload, ctx);
      if (result instanceof Promise)
        return result.then((r) => handleOptionalResult(r, input));
      return handleOptionalResult(result, input);
    }
    if (payload.value === void 0) {
      return payload;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "pattern", () => def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.innerType._zod.optin);
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
  });
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? /* @__PURE__ */ new Set([...def.innerType._zod.values, null]) : void 0;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === void 0) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => handleDefaultResult(result2, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === void 0) {
    payload.value = def.defaultValue;
  }
  return payload;
}
var $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === void 0) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => {
    const v = def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => handleNonOptionalResult(result2, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === void 0) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
var $ZodSuccess = /* @__PURE__ */ $constructor("$ZodSuccess", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError("ZodSuccess");
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => {
        payload.value = result2.issues.length === 0;
        return payload;
      });
    }
    payload.value = result.issues.length === 0;
    return payload;
  };
});
var $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result2) => {
        payload.value = result2.value;
        if (result2.issues.length) {
          payload.value = def.catchValue({
            ...payload,
            error: {
              issues: result2.issues.map((iss) => finalizeIssue(iss, ctx, config()))
            },
            input: payload.value
          });
          payload.issues = [];
          payload.fallback = true;
        }
        return payload;
      });
    }
    payload.value = result.value;
    if (result.issues.length) {
      payload.value = def.catchValue({
        ...payload,
        error: {
          issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
        },
        input: payload.value
      });
      payload.issues = [];
      payload.fallback = true;
    }
    return payload;
  };
});
var $ZodNaN = /* @__PURE__ */ $constructor("$ZodNaN", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    if (typeof payload.value !== "number" || !Number.isNaN(payload.value)) {
      payload.issues.push({
        input: payload.value,
        inst,
        expected: "nan",
        code: "invalid_type"
      });
      return payload;
    }
    return payload;
  };
});
var $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => def.in._zod.values);
  defineLazy(inst._zod, "optin", () => def.in._zod.optin);
  defineLazy(inst._zod, "optout", () => def.out._zod.optout);
  defineLazy(inst._zod, "propValues", () => def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right2) => handlePipeResult(right2, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left2) => handlePipeResult(left2, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.length) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues, fallback: left.fallback }, ctx);
}
var $ZodCodec = /* @__PURE__ */ $constructor("$ZodCodec", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => def.in._zod.values);
  defineLazy(inst._zod, "optin", () => def.in._zod.optin);
  defineLazy(inst._zod, "optout", () => def.out._zod.optout);
  defineLazy(inst._zod, "propValues", () => def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    const direction = ctx.direction || "forward";
    if (direction === "forward") {
      const left = def.in._zod.run(payload, ctx);
      if (left instanceof Promise) {
        return left.then((left2) => handleCodecAResult(left2, def, ctx));
      }
      return handleCodecAResult(left, def, ctx);
    } else {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right2) => handleCodecAResult(right2, def, ctx));
      }
      return handleCodecAResult(right, def, ctx);
    }
  };
});
function handleCodecAResult(result, def, ctx) {
  if (result.issues.length) {
    result.aborted = true;
    return result;
  }
  const direction = ctx.direction || "forward";
  if (direction === "forward") {
    const transformed = def.transform(result.value, result);
    if (transformed instanceof Promise) {
      return transformed.then((value) => handleCodecTxResult(result, value, def.out, ctx));
    }
    return handleCodecTxResult(result, transformed, def.out, ctx);
  } else {
    const transformed = def.reverseTransform(result.value, result);
    if (transformed instanceof Promise) {
      return transformed.then((value) => handleCodecTxResult(result, value, def.in, ctx));
    }
    return handleCodecTxResult(result, transformed, def.in, ctx);
  }
}
function handleCodecTxResult(left, value, nextSchema, ctx) {
  if (left.issues.length) {
    left.aborted = true;
    return left;
  }
  return nextSchema._zod.run({ value, issues: left.issues }, ctx);
}
var $ZodPreprocess = /* @__PURE__ */ $constructor("$ZodPreprocess", (inst, def) => {
  $ZodPipe.init(inst, def);
});
var $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "propValues", () => def.innerType._zod.propValues);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "optin", () => def.innerType?._zod?.optin);
  defineLazy(inst._zod, "optout", () => def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  payload.value = Object.freeze(payload.value);
  return payload;
}
var $ZodTemplateLiteral = /* @__PURE__ */ $constructor("$ZodTemplateLiteral", (inst, def) => {
  $ZodType.init(inst, def);
  const regexParts = [];
  for (const part of def.parts) {
    if (typeof part === "object" && part !== null) {
      if (!part._zod.pattern) {
        throw new Error(`Invalid template literal part, no pattern found: ${[...part._zod.traits].shift()}`);
      }
      const source = part._zod.pattern instanceof RegExp ? part._zod.pattern.source : part._zod.pattern;
      if (!source)
        throw new Error(`Invalid template literal part: ${part._zod.traits}`);
      const start2 = source.startsWith("^") ? 1 : 0;
      const end = source.endsWith("$") ? source.length - 1 : source.length;
      regexParts.push(source.slice(start2, end));
    } else if (part === null || primitiveTypes.has(typeof part)) {
      regexParts.push(escapeRegex(`${part}`));
    } else {
      throw new Error(`Invalid template literal part: ${part}`);
    }
  }
  inst._zod.pattern = new RegExp(`^${regexParts.join("")}$`);
  inst._zod.parse = (payload, _ctx) => {
    if (typeof payload.value !== "string") {
      payload.issues.push({
        input: payload.value,
        inst,
        expected: "string",
        code: "invalid_type"
      });
      return payload;
    }
    inst._zod.pattern.lastIndex = 0;
    if (!inst._zod.pattern.test(payload.value)) {
      payload.issues.push({
        input: payload.value,
        inst,
        code: "invalid_format",
        format: def.format ?? "template_literal",
        pattern: inst._zod.pattern.source
      });
      return payload;
    }
    return payload;
  };
});
var $ZodFunction = /* @__PURE__ */ $constructor("$ZodFunction", (inst, def) => {
  $ZodType.init(inst, def);
  inst._def = def;
  inst._zod.def = def;
  inst.implement = (func) => {
    if (typeof func !== "function") {
      throw new Error("implement() must be called with a function");
    }
    return function(...args) {
      const parsedArgs = inst._def.input ? parse(inst._def.input, args) : args;
      const result = Reflect.apply(func, this, parsedArgs);
      if (inst._def.output) {
        return parse(inst._def.output, result);
      }
      return result;
    };
  };
  inst.implementAsync = (func) => {
    if (typeof func !== "function") {
      throw new Error("implementAsync() must be called with a function");
    }
    return async function(...args) {
      const parsedArgs = inst._def.input ? await parseAsync(inst._def.input, args) : args;
      const result = await Reflect.apply(func, this, parsedArgs);
      if (inst._def.output) {
        return await parseAsync(inst._def.output, result);
      }
      return result;
    };
  };
  inst._zod.parse = (payload, _ctx) => {
    if (typeof payload.value !== "function") {
      payload.issues.push({
        code: "invalid_type",
        expected: "function",
        input: payload.value,
        inst
      });
      return payload;
    }
    const hasPromiseOutput = inst._def.output && inst._def.output._zod.def.type === "promise";
    if (hasPromiseOutput) {
      payload.value = inst.implementAsync(payload.value);
    } else {
      payload.value = inst.implement(payload.value);
    }
    return payload;
  };
  inst.input = (...args) => {
    const F = inst.constructor;
    if (Array.isArray(args[0])) {
      return new F({
        type: "function",
        input: new $ZodTuple({
          type: "tuple",
          items: args[0],
          rest: args[1]
        }),
        output: inst._def.output
      });
    }
    return new F({
      type: "function",
      input: args[0],
      output: inst._def.output
    });
  };
  inst.output = (output) => {
    const F = inst.constructor;
    return new F({
      type: "function",
      input: inst._def.input,
      output
    });
  };
  return inst;
});
var $ZodPromise = /* @__PURE__ */ $constructor("$ZodPromise", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    return Promise.resolve(payload.value).then((inner) => def.innerType._zod.run({ value: inner, issues: [] }, ctx));
  };
});
var $ZodLazy = /* @__PURE__ */ $constructor("$ZodLazy", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "innerType", () => {
    const d = def;
    if (!d._cachedInner)
      d._cachedInner = def.getter();
    return d._cachedInner;
  });
  defineLazy(inst._zod, "pattern", () => inst._zod.innerType?._zod?.pattern);
  defineLazy(inst._zod, "propValues", () => inst._zod.innerType?._zod?.propValues);
  defineLazy(inst._zod, "optin", () => inst._zod.innerType?._zod?.optin ?? void 0);
  defineLazy(inst._zod, "optout", () => inst._zod.innerType?._zod?.optout ?? void 0);
  inst._zod.parse = (payload, ctx) => {
    const inner = inst._zod.innerType;
    return inner._zod.run(payload, ctx);
  };
});
var $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r2) => handleRefineResult(r2, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      // incorporates params.error into issue reporting
      path: [...inst._zod.def.path ?? []],
      // incorporates params.error into issue reporting
      continue: !inst._zod.def.abort
      // params: inst._zod.def.params,
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}

// node_modules/zod/v4/locales/index.js
var locales_exports = {};
__export(locales_exports, {
  ar: () => ar_default,
  az: () => az_default,
  be: () => be_default,
  bg: () => bg_default,
  ca: () => ca_default,
  cs: () => cs_default,
  da: () => da_default,
  de: () => de_default,
  el: () => el_default,
  en: () => en_default,
  eo: () => eo_default,
  es: () => es_default,
  fa: () => fa_default,
  fi: () => fi_default,
  fr: () => fr_default,
  frCA: () => fr_CA_default,
  he: () => he_default,
  hr: () => hr_default,
  hu: () => hu_default,
  hy: () => hy_default,
  id: () => id_default,
  is: () => is_default,
  it: () => it_default,
  ja: () => ja_default,
  ka: () => ka_default,
  kh: () => kh_default,
  km: () => km_default,
  ko: () => ko_default,
  lt: () => lt_default,
  mk: () => mk_default,
  ms: () => ms_default,
  nl: () => nl_default,
  no: () => no_default,
  ota: () => ota_default,
  pl: () => pl_default,
  ps: () => ps_default,
  pt: () => pt_default,
  ro: () => ro_default,
  ru: () => ru_default,
  sl: () => sl_default,
  sv: () => sv_default,
  ta: () => ta_default,
  th: () => th_default,
  tr: () => tr_default,
  ua: () => ua_default,
  uk: () => uk_default,
  ur: () => ur_default,
  uz: () => uz_default,
  vi: () => vi_default,
  yo: () => yo_default,
  zhCN: () => zh_CN_default,
  zhTW: () => zh_TW_default
});

// node_modules/zod/v4/locales/ar.js
var error = () => {
  const Sizable = {
    string: { unit: "حرف", verb: "أن يحوي" },
    file: { unit: "بايت", verb: "أن يحوي" },
    array: { unit: "عنصر", verb: "أن يحوي" },
    set: { unit: "عنصر", verb: "أن يحوي" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "مدخل",
    email: "بريد إلكتروني",
    url: "رابط",
    emoji: "إيموجي",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "تاريخ ووقت بمعيار ISO",
    date: "تاريخ بمعيار ISO",
    time: "وقت بمعيار ISO",
    duration: "مدة بمعيار ISO",
    ipv4: "عنوان IPv4",
    ipv6: "عنوان IPv6",
    cidrv4: "مدى عناوين بصيغة IPv4",
    cidrv6: "مدى عناوين بصيغة IPv6",
    base64: "نَص بترميز base64-encoded",
    base64url: "نَص بترميز base64url-encoded",
    json_string: "نَص على هيئة JSON",
    e164: "رقم هاتف بمعيار E.164",
    jwt: "JWT",
    template_literal: "مدخل"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `مدخلات غير مقبولة: يفترض إدخال instanceof ${issue2.expected}، ولكن تم إدخال ${received}`;
        }
        return `مدخلات غير مقبولة: يفترض إدخال ${expected}، ولكن تم إدخال ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `مدخلات غير مقبولة: يفترض إدخال ${stringifyPrimitive(issue2.values[0])}`;
        return `اختيار غير مقبول: يتوقع انتقاء أحد هذه الخيارات: ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return ` أكبر من اللازم: يفترض أن تكون ${issue2.origin ?? "القيمة"} ${adj} ${issue2.maximum.toString()} ${sizing.unit ?? "عنصر"}`;
        return `أكبر من اللازم: يفترض أن تكون ${issue2.origin ?? "القيمة"} ${adj} ${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `أصغر من اللازم: يفترض لـ ${issue2.origin} أن يكون ${adj} ${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `أصغر من اللازم: يفترض لـ ${issue2.origin} أن يكون ${adj} ${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `نَص غير مقبول: يجب أن يبدأ بـ "${issue2.prefix}"`;
        if (_issue.format === "ends_with")
          return `نَص غير مقبول: يجب أن ينتهي بـ "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `نَص غير مقبول: يجب أن يتضمَّن "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `نَص غير مقبول: يجب أن يطابق النمط ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} غير مقبول`;
      }
      case "not_multiple_of":
        return `رقم غير مقبول: يجب أن يكون من مضاعفات ${issue2.divisor}`;
      case "unrecognized_keys":
        return `معرف${issue2.keys.length > 1 ? "ات" : ""} غريب${issue2.keys.length > 1 ? "ة" : ""}: ${joinValues(issue2.keys, "، ")}`;
      case "invalid_key":
        return `معرف غير مقبول في ${issue2.origin}`;
      case "invalid_union":
        return "مدخل غير مقبول";
      case "invalid_element":
        return `مدخل غير مقبول في ${issue2.origin}`;
      default:
        return "مدخل غير مقبول";
    }
  };
};
function ar_default() {
  return {
    localeError: error()
  };
}

// node_modules/zod/v4/locales/az.js
var error2 = () => {
  const Sizable = {
    string: { unit: "simvol", verb: "olmalıdır" },
    file: { unit: "bayt", verb: "olmalıdır" },
    array: { unit: "element", verb: "olmalıdır" },
    set: { unit: "element", verb: "olmalıdır" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "email address",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datetime",
    date: "ISO date",
    time: "ISO time",
    duration: "ISO duration",
    ipv4: "IPv4 address",
    ipv6: "IPv6 address",
    cidrv4: "IPv4 range",
    cidrv6: "IPv6 range",
    base64: "base64-encoded string",
    base64url: "base64url-encoded string",
    json_string: "JSON string",
    e164: "E.164 number",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Yanlış dəyər: gözlənilən instanceof ${issue2.expected}, daxil olan ${received}`;
        }
        return `Yanlış dəyər: gözlənilən ${expected}, daxil olan ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Yanlış dəyər: gözlənilən ${stringifyPrimitive(issue2.values[0])}`;
        return `Yanlış seçim: aşağıdakılardan biri olmalıdır: ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Çox böyük: gözlənilən ${issue2.origin ?? "dəyər"} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "element"}`;
        return `Çox böyük: gözlənilən ${issue2.origin ?? "dəyər"} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Çox kiçik: gözlənilən ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        return `Çox kiçik: gözlənilən ${issue2.origin} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Yanlış mətn: "${_issue.prefix}" ilə başlamalıdır`;
        if (_issue.format === "ends_with")
          return `Yanlış mətn: "${_issue.suffix}" ilə bitməlidir`;
        if (_issue.format === "includes")
          return `Yanlış mətn: "${_issue.includes}" daxil olmalıdır`;
        if (_issue.format === "regex")
          return `Yanlış mətn: ${_issue.pattern} şablonuna uyğun olmalıdır`;
        return `Yanlış ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Yanlış ədəd: ${issue2.divisor} ilə bölünə bilən olmalıdır`;
      case "unrecognized_keys":
        return `Tanınmayan açar${issue2.keys.length > 1 ? "lar" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `${issue2.origin} daxilində yanlış açar`;
      case "invalid_union":
        return "Yanlış dəyər";
      case "invalid_element":
        return `${issue2.origin} daxilində yanlış dəyər`;
      default:
        return `Yanlış dəyər`;
    }
  };
};
function az_default() {
  return {
    localeError: error2()
  };
}

// node_modules/zod/v4/locales/be.js
function getBelarusianPlural(count, one, few, many) {
  const absCount = Math.abs(count);
  const lastDigit = absCount % 10;
  const lastTwoDigits = absCount % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 19) {
    return many;
  }
  if (lastDigit === 1) {
    return one;
  }
  if (lastDigit >= 2 && lastDigit <= 4) {
    return few;
  }
  return many;
}
var error3 = () => {
  const Sizable = {
    string: {
      unit: {
        one: "сімвал",
        few: "сімвалы",
        many: "сімвалаў"
      },
      verb: "мець"
    },
    array: {
      unit: {
        one: "элемент",
        few: "элементы",
        many: "элементаў"
      },
      verb: "мець"
    },
    set: {
      unit: {
        one: "элемент",
        few: "элементы",
        many: "элементаў"
      },
      verb: "мець"
    },
    file: {
      unit: {
        one: "байт",
        few: "байты",
        many: "байтаў"
      },
      verb: "мець"
    }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "увод",
    email: "email адрас",
    url: "URL",
    emoji: "эмодзі",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO дата і час",
    date: "ISO дата",
    time: "ISO час",
    duration: "ISO працягласць",
    ipv4: "IPv4 адрас",
    ipv6: "IPv6 адрас",
    cidrv4: "IPv4 дыяпазон",
    cidrv6: "IPv6 дыяпазон",
    base64: "радок у фармаце base64",
    base64url: "радок у фармаце base64url",
    json_string: "JSON радок",
    e164: "нумар E.164",
    jwt: "JWT",
    template_literal: "увод"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "лік",
    array: "масіў"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Няправільны ўвод: чакаўся instanceof ${issue2.expected}, атрымана ${received}`;
        }
        return `Няправільны ўвод: чакаўся ${expected}, атрымана ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Няправільны ўвод: чакалася ${stringifyPrimitive(issue2.values[0])}`;
        return `Няправільны варыянт: чакаўся адзін з ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          const maxValue = Number(issue2.maximum);
          const unit = getBelarusianPlural(maxValue, sizing.unit.one, sizing.unit.few, sizing.unit.many);
          return `Занадта вялікі: чакалася, што ${issue2.origin ?? "значэнне"} павінна ${sizing.verb} ${adj}${issue2.maximum.toString()} ${unit}`;
        }
        return `Занадта вялікі: чакалася, што ${issue2.origin ?? "значэнне"} павінна быць ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          const minValue = Number(issue2.minimum);
          const unit = getBelarusianPlural(minValue, sizing.unit.one, sizing.unit.few, sizing.unit.many);
          return `Занадта малы: чакалася, што ${issue2.origin} павінна ${sizing.verb} ${adj}${issue2.minimum.toString()} ${unit}`;
        }
        return `Занадта малы: чакалася, што ${issue2.origin} павінна быць ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Няправільны радок: павінен пачынацца з "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Няправільны радок: павінен заканчвацца на "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Няправільны радок: павінен змяшчаць "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Няправільны радок: павінен адпавядаць шаблону ${_issue.pattern}`;
        return `Няправільны ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Няправільны лік: павінен быць кратным ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Нераспазнаны ${issue2.keys.length > 1 ? "ключы" : "ключ"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Няправільны ключ у ${issue2.origin}`;
      case "invalid_union":
        return "Няправільны ўвод";
      case "invalid_element":
        return `Няправільнае значэнне ў ${issue2.origin}`;
      default:
        return `Няправільны ўвод`;
    }
  };
};
function be_default() {
  return {
    localeError: error3()
  };
}

// node_modules/zod/v4/locales/bg.js
var error4 = () => {
  const Sizable = {
    string: { unit: "символа", verb: "да съдържа" },
    file: { unit: "байта", verb: "да съдържа" },
    array: { unit: "елемента", verb: "да съдържа" },
    set: { unit: "елемента", verb: "да съдържа" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "вход",
    email: "имейл адрес",
    url: "URL",
    emoji: "емоджи",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO време",
    date: "ISO дата",
    time: "ISO време",
    duration: "ISO продължителност",
    ipv4: "IPv4 адрес",
    ipv6: "IPv6 адрес",
    cidrv4: "IPv4 диапазон",
    cidrv6: "IPv6 диапазон",
    base64: "base64-кодиран низ",
    base64url: "base64url-кодиран низ",
    json_string: "JSON низ",
    e164: "E.164 номер",
    jwt: "JWT",
    template_literal: "вход"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "число",
    array: "масив"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Невалиден вход: очакван instanceof ${issue2.expected}, получен ${received}`;
        }
        return `Невалиден вход: очакван ${expected}, получен ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Невалиден вход: очакван ${stringifyPrimitive(issue2.values[0])}`;
        return `Невалидна опция: очаквано едно от ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Твърде голямо: очаква се ${issue2.origin ?? "стойност"} да съдържа ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "елемента"}`;
        return `Твърде голямо: очаква се ${issue2.origin ?? "стойност"} да бъде ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Твърде малко: очаква се ${issue2.origin} да съдържа ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Твърде малко: очаква се ${issue2.origin} да бъде ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Невалиден низ: трябва да започва с "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Невалиден низ: трябва да завършва с "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Невалиден низ: трябва да включва "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Невалиден низ: трябва да съвпада с ${_issue.pattern}`;
        let invalid_adj = "Невалиден";
        if (_issue.format === "emoji")
          invalid_adj = "Невалидно";
        if (_issue.format === "datetime")
          invalid_adj = "Невалидно";
        if (_issue.format === "date")
          invalid_adj = "Невалидна";
        if (_issue.format === "time")
          invalid_adj = "Невалидно";
        if (_issue.format === "duration")
          invalid_adj = "Невалидна";
        return `${invalid_adj} ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Невалидно число: трябва да бъде кратно на ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Неразпознат${issue2.keys.length > 1 ? "и" : ""} ключ${issue2.keys.length > 1 ? "ове" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Невалиден ключ в ${issue2.origin}`;
      case "invalid_union":
        return "Невалиден вход";
      case "invalid_element":
        return `Невалидна стойност в ${issue2.origin}`;
      default:
        return `Невалиден вход`;
    }
  };
};
function bg_default() {
  return {
    localeError: error4()
  };
}

// node_modules/zod/v4/locales/ca.js
var error5 = () => {
  const Sizable = {
    string: { unit: "caràcters", verb: "contenir" },
    file: { unit: "bytes", verb: "contenir" },
    array: { unit: "elements", verb: "contenir" },
    set: { unit: "elements", verb: "contenir" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "entrada",
    email: "adreça electrònica",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "data i hora ISO",
    date: "data ISO",
    time: "hora ISO",
    duration: "durada ISO",
    ipv4: "adreça IPv4",
    ipv6: "adreça IPv6",
    cidrv4: "rang IPv4",
    cidrv6: "rang IPv6",
    base64: "cadena codificada en base64",
    base64url: "cadena codificada en base64url",
    json_string: "cadena JSON",
    e164: "número E.164",
    jwt: "JWT",
    template_literal: "entrada"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Tipus invàlid: s'esperava instanceof ${issue2.expected}, s'ha rebut ${received}`;
        }
        return `Tipus invàlid: s'esperava ${expected}, s'ha rebut ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Valor invàlid: s'esperava ${stringifyPrimitive(issue2.values[0])}`;
        return `Opció invàlida: s'esperava una de ${joinValues(issue2.values, " o ")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "com a màxim" : "menys de";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Massa gran: s'esperava que ${issue2.origin ?? "el valor"} contingués ${adj} ${issue2.maximum.toString()} ${sizing.unit ?? "elements"}`;
        return `Massa gran: s'esperava que ${issue2.origin ?? "el valor"} fos ${adj} ${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? "com a mínim" : "més de";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Massa petit: s'esperava que ${issue2.origin} contingués ${adj} ${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Massa petit: s'esperava que ${issue2.origin} fos ${adj} ${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Format invàlid: ha de començar amb "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Format invàlid: ha d'acabar amb "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Format invàlid: ha d'incloure "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Format invàlid: ha de coincidir amb el patró ${_issue.pattern}`;
        return `Format invàlid per a ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Número invàlid: ha de ser múltiple de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Clau${issue2.keys.length > 1 ? "s" : ""} no reconeguda${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Clau invàlida a ${issue2.origin}`;
      case "invalid_union":
        return "Entrada invàlida";
      // Could also be "Tipus d'unió invàlid" but "Entrada invàlida" is more general
      case "invalid_element":
        return `Element invàlid a ${issue2.origin}`;
      default:
        return `Entrada invàlida`;
    }
  };
};
function ca_default() {
  return {
    localeError: error5()
  };
}

// node_modules/zod/v4/locales/cs.js
var error6 = () => {
  const Sizable = {
    string: { unit: "znaků", verb: "mít" },
    file: { unit: "bajtů", verb: "mít" },
    array: { unit: "prvků", verb: "mít" },
    set: { unit: "prvků", verb: "mít" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "regulární výraz",
    email: "e-mailová adresa",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "datum a čas ve formátu ISO",
    date: "datum ve formátu ISO",
    time: "čas ve formátu ISO",
    duration: "doba trvání ISO",
    ipv4: "IPv4 adresa",
    ipv6: "IPv6 adresa",
    cidrv4: "rozsah IPv4",
    cidrv6: "rozsah IPv6",
    base64: "řetězec zakódovaný ve formátu base64",
    base64url: "řetězec zakódovaný ve formátu base64url",
    json_string: "řetězec ve formátu JSON",
    e164: "číslo E.164",
    jwt: "JWT",
    template_literal: "vstup"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "číslo",
    string: "řetězec",
    function: "funkce",
    array: "pole"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Neplatný vstup: očekáváno instanceof ${issue2.expected}, obdrženo ${received}`;
        }
        return `Neplatný vstup: očekáváno ${expected}, obdrženo ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Neplatný vstup: očekáváno ${stringifyPrimitive(issue2.values[0])}`;
        return `Neplatná možnost: očekávána jedna z hodnot ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Hodnota je příliš velká: ${issue2.origin ?? "hodnota"} musí mít ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "prvků"}`;
        }
        return `Hodnota je příliš velká: ${issue2.origin ?? "hodnota"} musí být ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Hodnota je příliš malá: ${issue2.origin ?? "hodnota"} musí mít ${adj}${issue2.minimum.toString()} ${sizing.unit ?? "prvků"}`;
        }
        return `Hodnota je příliš malá: ${issue2.origin ?? "hodnota"} musí být ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Neplatný řetězec: musí začínat na "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Neplatný řetězec: musí končit na "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Neplatný řetězec: musí obsahovat "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Neplatný řetězec: musí odpovídat vzoru ${_issue.pattern}`;
        return `Neplatný formát ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Neplatné číslo: musí být násobkem ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Neznámé klíče: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Neplatný klíč v ${issue2.origin}`;
      case "invalid_union":
        return "Neplatný vstup";
      case "invalid_element":
        return `Neplatná hodnota v ${issue2.origin}`;
      default:
        return `Neplatný vstup`;
    }
  };
};
function cs_default() {
  return {
    localeError: error6()
  };
}

// node_modules/zod/v4/locales/da.js
var error7 = () => {
  const Sizable = {
    string: { unit: "tegn", verb: "havde" },
    file: { unit: "bytes", verb: "havde" },
    array: { unit: "elementer", verb: "indeholdt" },
    set: { unit: "elementer", verb: "indeholdt" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "e-mailadresse",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO dato- og klokkeslæt",
    date: "ISO-dato",
    time: "ISO-klokkeslæt",
    duration: "ISO-varighed",
    ipv4: "IPv4-område",
    ipv6: "IPv6-område",
    cidrv4: "IPv4-spektrum",
    cidrv6: "IPv6-spektrum",
    base64: "base64-kodet streng",
    base64url: "base64url-kodet streng",
    json_string: "JSON-streng",
    e164: "E.164-nummer",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN",
    string: "streng",
    number: "tal",
    boolean: "boolean",
    array: "liste",
    object: "objekt",
    set: "sæt",
    file: "fil"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Ugyldigt input: forventede instanceof ${issue2.expected}, fik ${received}`;
        }
        return `Ugyldigt input: forventede ${expected}, fik ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Ugyldig værdi: forventede ${stringifyPrimitive(issue2.values[0])}`;
        return `Ugyldigt valg: forventede en af følgende ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        if (sizing)
          return `For stor: forventede ${origin ?? "value"} ${sizing.verb} ${adj} ${issue2.maximum.toString()} ${sizing.unit ?? "elementer"}`;
        return `For stor: forventede ${origin ?? "value"} havde ${adj} ${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        if (sizing) {
          return `For lille: forventede ${origin} ${sizing.verb} ${adj} ${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `For lille: forventede ${origin} havde ${adj} ${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Ugyldig streng: skal starte med "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Ugyldig streng: skal ende med "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Ugyldig streng: skal indeholde "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Ugyldig streng: skal matche mønsteret ${_issue.pattern}`;
        return `Ugyldig ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Ugyldigt tal: skal være deleligt med ${issue2.divisor}`;
      case "unrecognized_keys":
        return `${issue2.keys.length > 1 ? "Ukendte nøgler" : "Ukendt nøgle"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Ugyldig nøgle i ${issue2.origin}`;
      case "invalid_union":
        return "Ugyldigt input: matcher ingen af de tilladte typer";
      case "invalid_element":
        return `Ugyldig værdi i ${issue2.origin}`;
      default:
        return `Ugyldigt input`;
    }
  };
};
function da_default() {
  return {
    localeError: error7()
  };
}

// node_modules/zod/v4/locales/de.js
var error8 = () => {
  const Sizable = {
    string: { unit: "Zeichen", verb: "zu haben" },
    file: { unit: "Bytes", verb: "zu haben" },
    array: { unit: "Elemente", verb: "zu haben" },
    set: { unit: "Elemente", verb: "zu haben" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "Eingabe",
    email: "E-Mail-Adresse",
    url: "URL",
    emoji: "Emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO-Datum und -Uhrzeit",
    date: "ISO-Datum",
    time: "ISO-Uhrzeit",
    duration: "ISO-Dauer",
    ipv4: "IPv4-Adresse",
    ipv6: "IPv6-Adresse",
    cidrv4: "IPv4-Bereich",
    cidrv6: "IPv6-Bereich",
    base64: "Base64-codierter String",
    base64url: "Base64-URL-codierter String",
    json_string: "JSON-String",
    e164: "E.164-Nummer",
    jwt: "JWT",
    template_literal: "Eingabe"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "Zahl",
    array: "Array"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Ungültige Eingabe: erwartet instanceof ${issue2.expected}, erhalten ${received}`;
        }
        return `Ungültige Eingabe: erwartet ${expected}, erhalten ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Ungültige Eingabe: erwartet ${stringifyPrimitive(issue2.values[0])}`;
        return `Ungültige Option: erwartet eine von ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Zu groß: erwartet, dass ${issue2.origin ?? "Wert"} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "Elemente"} hat`;
        return `Zu groß: erwartet, dass ${issue2.origin ?? "Wert"} ${adj}${issue2.maximum.toString()} ist`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Zu klein: erwartet, dass ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit} hat`;
        }
        return `Zu klein: erwartet, dass ${issue2.origin} ${adj}${issue2.minimum.toString()} ist`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Ungültiger String: muss mit "${_issue.prefix}" beginnen`;
        if (_issue.format === "ends_with")
          return `Ungültiger String: muss mit "${_issue.suffix}" enden`;
        if (_issue.format === "includes")
          return `Ungültiger String: muss "${_issue.includes}" enthalten`;
        if (_issue.format === "regex")
          return `Ungültiger String: muss dem Muster ${_issue.pattern} entsprechen`;
        return `Ungültig: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Ungültige Zahl: muss ein Vielfaches von ${issue2.divisor} sein`;
      case "unrecognized_keys":
        return `${issue2.keys.length > 1 ? "Unbekannte Schlüssel" : "Unbekannter Schlüssel"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Ungültiger Schlüssel in ${issue2.origin}`;
      case "invalid_union":
        return "Ungültige Eingabe";
      case "invalid_element":
        return `Ungültiger Wert in ${issue2.origin}`;
      default:
        return `Ungültige Eingabe`;
    }
  };
};
function de_default() {
  return {
    localeError: error8()
  };
}

// node_modules/zod/v4/locales/el.js
var error9 = () => {
  const Sizable = {
    string: { unit: "χαρακτήρες", verb: "να έχει" },
    file: { unit: "bytes", verb: "να έχει" },
    array: { unit: "στοιχεία", verb: "να έχει" },
    set: { unit: "στοιχεία", verb: "να έχει" },
    map: { unit: "καταχωρήσεις", verb: "να έχει" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "είσοδος",
    email: "διεύθυνση email",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO ημερομηνία και ώρα",
    date: "ISO ημερομηνία",
    time: "ISO ώρα",
    duration: "ISO διάρκεια",
    ipv4: "διεύθυνση IPv4",
    ipv6: "διεύθυνση IPv6",
    mac: "διεύθυνση MAC",
    cidrv4: "εύρος IPv4",
    cidrv6: "εύρος IPv6",
    base64: "συμβολοσειρά κωδικοποιημένη σε base64",
    base64url: "συμβολοσειρά κωδικοποιημένη σε base64url",
    json_string: "συμβολοσειρά JSON",
    e164: "αριθμός E.164",
    jwt: "JWT",
    template_literal: "είσοδος"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (typeof issue2.expected === "string" && /^[A-Z]/.test(issue2.expected)) {
          return `Μη έγκυρη είσοδος: αναμενόταν instanceof ${issue2.expected}, λήφθηκε ${received}`;
        }
        return `Μη έγκυρη είσοδος: αναμενόταν ${expected}, λήφθηκε ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Μη έγκυρη είσοδος: αναμενόταν ${stringifyPrimitive(issue2.values[0])}`;
        return `Μη έγκυρη επιλογή: αναμενόταν ένα από ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Πολύ μεγάλο: αναμενόταν ${issue2.origin ?? "τιμή"} να έχει ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "στοιχεία"}`;
        return `Πολύ μεγάλο: αναμενόταν ${issue2.origin ?? "τιμή"} να είναι ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Πολύ μικρό: αναμενόταν ${issue2.origin} να έχει ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Πολύ μικρό: αναμενόταν ${issue2.origin} να είναι ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Μη έγκυρη συμβολοσειρά: πρέπει να ξεκινά με "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Μη έγκυρη συμβολοσειρά: πρέπει να τελειώνει με "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Μη έγκυρη συμβολοσειρά: πρέπει να περιέχει "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Μη έγκυρη συμβολοσειρά: πρέπει να ταιριάζει με το μοτίβο ${_issue.pattern}`;
        return `Μη έγκυρο: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Μη έγκυρος αριθμός: πρέπει να είναι πολλαπλάσιο του ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Άγνωστ${issue2.keys.length > 1 ? "α" : "ο"} κλειδ${issue2.keys.length > 1 ? "ιά" : "ί"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Μη έγκυρο κλειδί στο ${issue2.origin}`;
      case "invalid_union":
        return "Μη έγκυρη είσοδος";
      case "invalid_element":
        return `Μη έγκυρη τιμή στο ${issue2.origin}`;
      default:
        return `Μη έγκυρη είσοδος`;
    }
  };
};
function el_default() {
  return {
    localeError: error9()
  };
}

// node_modules/zod/v4/locales/en.js
var error10 = () => {
  const Sizable = {
    string: { unit: "characters", verb: "to have" },
    file: { unit: "bytes", verb: "to have" },
    array: { unit: "items", verb: "to have" },
    set: { unit: "items", verb: "to have" },
    map: { unit: "entries", verb: "to have" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "email address",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datetime",
    date: "ISO date",
    time: "ISO time",
    duration: "ISO duration",
    ipv4: "IPv4 address",
    ipv6: "IPv6 address",
    mac: "MAC address",
    cidrv4: "IPv4 range",
    cidrv6: "IPv6 range",
    base64: "base64-encoded string",
    base64url: "base64url-encoded string",
    json_string: "JSON string",
    e164: "E.164 number",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    // Compatibility: "nan" -> "NaN" for display
    nan: "NaN"
    // All other type names omitted - they fall back to raw values via ?? operator
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        return `Invalid input: expected ${expected}, received ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Invalid input: expected ${stringifyPrimitive(issue2.values[0])}`;
        return `Invalid option: expected one of ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Too big: expected ${issue2.origin ?? "value"} to have ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elements"}`;
        return `Too big: expected ${issue2.origin ?? "value"} to be ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Too small: expected ${issue2.origin} to have ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Too small: expected ${issue2.origin} to be ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Invalid string: must start with "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Invalid string: must end with "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Invalid string: must include "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Invalid string: must match pattern ${_issue.pattern}`;
        return `Invalid ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Invalid number: must be a multiple of ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Unrecognized key${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Invalid key in ${issue2.origin}`;
      case "invalid_union":
        if (issue2.options && Array.isArray(issue2.options) && issue2.options.length > 0) {
          const opts = issue2.options.map((o) => `'${o}'`).join(" | ");
          return `Invalid discriminator value. Expected ${opts}`;
        }
        return "Invalid input";
      case "invalid_element":
        return `Invalid value in ${issue2.origin}`;
      default:
        return `Invalid input`;
    }
  };
};
function en_default() {
  return {
    localeError: error10()
  };
}

// node_modules/zod/v4/locales/eo.js
var error11 = () => {
  const Sizable = {
    string: { unit: "karaktrojn", verb: "havi" },
    file: { unit: "bajtojn", verb: "havi" },
    array: { unit: "elementojn", verb: "havi" },
    set: { unit: "elementojn", verb: "havi" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "enigo",
    email: "retadreso",
    url: "URL",
    emoji: "emoĝio",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO-datotempo",
    date: "ISO-dato",
    time: "ISO-tempo",
    duration: "ISO-daŭro",
    ipv4: "IPv4-adreso",
    ipv6: "IPv6-adreso",
    cidrv4: "IPv4-rango",
    cidrv6: "IPv6-rango",
    base64: "64-ume kodita karaktraro",
    base64url: "URL-64-ume kodita karaktraro",
    json_string: "JSON-karaktraro",
    e164: "E.164-nombro",
    jwt: "JWT",
    template_literal: "enigo"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "nombro",
    array: "tabelo",
    null: "senvalora"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Nevalida enigo: atendiĝis instanceof ${issue2.expected}, riceviĝis ${received}`;
        }
        return `Nevalida enigo: atendiĝis ${expected}, riceviĝis ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Nevalida enigo: atendiĝis ${stringifyPrimitive(issue2.values[0])}`;
        return `Nevalida opcio: atendiĝis unu el ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Tro granda: atendiĝis ke ${issue2.origin ?? "valoro"} havu ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementojn"}`;
        return `Tro granda: atendiĝis ke ${issue2.origin ?? "valoro"} havu ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Tro malgranda: atendiĝis ke ${issue2.origin} havu ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Tro malgranda: atendiĝis ke ${issue2.origin} estu ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Nevalida karaktraro: devas komenciĝi per "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Nevalida karaktraro: devas finiĝi per "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Nevalida karaktraro: devas inkluzivi "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Nevalida karaktraro: devas kongrui kun la modelo ${_issue.pattern}`;
        return `Nevalida ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Nevalida nombro: devas esti oblo de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Nekonata${issue2.keys.length > 1 ? "j" : ""} ŝlosilo${issue2.keys.length > 1 ? "j" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Nevalida ŝlosilo en ${issue2.origin}`;
      case "invalid_union":
        return "Nevalida enigo";
      case "invalid_element":
        return `Nevalida valoro en ${issue2.origin}`;
      default:
        return `Nevalida enigo`;
    }
  };
};
function eo_default() {
  return {
    localeError: error11()
  };
}

// node_modules/zod/v4/locales/es.js
var error12 = () => {
  const Sizable = {
    string: { unit: "caracteres", verb: "tener" },
    file: { unit: "bytes", verb: "tener" },
    array: { unit: "elementos", verb: "tener" },
    set: { unit: "elementos", verb: "tener" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "entrada",
    email: "dirección de correo electrónico",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "fecha y hora ISO",
    date: "fecha ISO",
    time: "hora ISO",
    duration: "duración ISO",
    ipv4: "dirección IPv4",
    ipv6: "dirección IPv6",
    cidrv4: "rango IPv4",
    cidrv6: "rango IPv6",
    base64: "cadena codificada en base64",
    base64url: "URL codificada en base64",
    json_string: "cadena JSON",
    e164: "número E.164",
    jwt: "JWT",
    template_literal: "entrada"
  };
  const TypeDictionary = {
    nan: "NaN",
    string: "texto",
    number: "número",
    boolean: "booleano",
    array: "arreglo",
    object: "objeto",
    set: "conjunto",
    file: "archivo",
    date: "fecha",
    bigint: "número grande",
    symbol: "símbolo",
    undefined: "indefinido",
    null: "nulo",
    function: "función",
    map: "mapa",
    record: "registro",
    tuple: "tupla",
    enum: "enumeración",
    union: "unión",
    literal: "literal",
    promise: "promesa",
    void: "vacío",
    never: "nunca",
    unknown: "desconocido",
    any: "cualquiera"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Entrada inválida: se esperaba instanceof ${issue2.expected}, recibido ${received}`;
        }
        return `Entrada inválida: se esperaba ${expected}, recibido ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Entrada inválida: se esperaba ${stringifyPrimitive(issue2.values[0])}`;
        return `Opción inválida: se esperaba una de ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        if (sizing)
          return `Demasiado grande: se esperaba que ${origin ?? "valor"} tuviera ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementos"}`;
        return `Demasiado grande: se esperaba que ${origin ?? "valor"} fuera ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        if (sizing) {
          return `Demasiado pequeño: se esperaba que ${origin} tuviera ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Demasiado pequeño: se esperaba que ${origin} fuera ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Cadena inválida: debe comenzar con "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Cadena inválida: debe terminar en "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Cadena inválida: debe incluir "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Cadena inválida: debe coincidir con el patrón ${_issue.pattern}`;
        return `Inválido ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Número inválido: debe ser múltiplo de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Llave${issue2.keys.length > 1 ? "s" : ""} desconocida${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Llave inválida en ${TypeDictionary[issue2.origin] ?? issue2.origin}`;
      case "invalid_union":
        return "Entrada inválida";
      case "invalid_element":
        return `Valor inválido en ${TypeDictionary[issue2.origin] ?? issue2.origin}`;
      default:
        return `Entrada inválida`;
    }
  };
};
function es_default() {
  return {
    localeError: error12()
  };
}

// node_modules/zod/v4/locales/fa.js
var error13 = () => {
  const Sizable = {
    string: { unit: "کاراکتر", verb: "داشته باشد" },
    file: { unit: "بایت", verb: "داشته باشد" },
    array: { unit: "آیتم", verb: "داشته باشد" },
    set: { unit: "آیتم", verb: "داشته باشد" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ورودی",
    email: "آدرس ایمیل",
    url: "URL",
    emoji: "ایموجی",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "تاریخ و زمان ایزو",
    date: "تاریخ ایزو",
    time: "زمان ایزو",
    duration: "مدت زمان ایزو",
    ipv4: "IPv4 آدرس",
    ipv6: "IPv6 آدرس",
    cidrv4: "IPv4 دامنه",
    cidrv6: "IPv6 دامنه",
    base64: "base64-encoded رشته",
    base64url: "base64url-encoded رشته",
    json_string: "JSON رشته",
    e164: "E.164 عدد",
    jwt: "JWT",
    template_literal: "ورودی"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "عدد",
    array: "آرایه"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `ورودی نامعتبر: می‌بایست instanceof ${issue2.expected} می‌بود، ${received} دریافت شد`;
        }
        return `ورودی نامعتبر: می‌بایست ${expected} می‌بود، ${received} دریافت شد`;
      }
      case "invalid_value":
        if (issue2.values.length === 1) {
          return `ورودی نامعتبر: می‌بایست ${stringifyPrimitive(issue2.values[0])} می‌بود`;
        }
        return `گزینه نامعتبر: می‌بایست یکی از ${joinValues(issue2.values, "|")} می‌بود`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `خیلی بزرگ: ${issue2.origin ?? "مقدار"} باید ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "عنصر"} باشد`;
        }
        return `خیلی بزرگ: ${issue2.origin ?? "مقدار"} باید ${adj}${issue2.maximum.toString()} باشد`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `خیلی کوچک: ${issue2.origin} باید ${adj}${issue2.minimum.toString()} ${sizing.unit} باشد`;
        }
        return `خیلی کوچک: ${issue2.origin} باید ${adj}${issue2.minimum.toString()} باشد`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `رشته نامعتبر: باید با "${_issue.prefix}" شروع شود`;
        }
        if (_issue.format === "ends_with") {
          return `رشته نامعتبر: باید با "${_issue.suffix}" تمام شود`;
        }
        if (_issue.format === "includes") {
          return `رشته نامعتبر: باید شامل "${_issue.includes}" باشد`;
        }
        if (_issue.format === "regex") {
          return `رشته نامعتبر: باید با الگوی ${_issue.pattern} مطابقت داشته باشد`;
        }
        return `${FormatDictionary[_issue.format] ?? issue2.format} نامعتبر`;
      }
      case "not_multiple_of":
        return `عدد نامعتبر: باید مضرب ${issue2.divisor} باشد`;
      case "unrecognized_keys":
        return `کلید${issue2.keys.length > 1 ? "های" : ""} ناشناس: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `کلید ناشناس در ${issue2.origin}`;
      case "invalid_union":
        return `ورودی نامعتبر`;
      case "invalid_element":
        return `مقدار نامعتبر در ${issue2.origin}`;
      default:
        return `ورودی نامعتبر`;
    }
  };
};
function fa_default() {
  return {
    localeError: error13()
  };
}

// node_modules/zod/v4/locales/fi.js
var error14 = () => {
  const Sizable = {
    string: { unit: "merkkiä", subject: "merkkijonon" },
    file: { unit: "tavua", subject: "tiedoston" },
    array: { unit: "alkiota", subject: "listan" },
    set: { unit: "alkiota", subject: "joukon" },
    number: { unit: "", subject: "luvun" },
    bigint: { unit: "", subject: "suuren kokonaisluvun" },
    int: { unit: "", subject: "kokonaisluvun" },
    date: { unit: "", subject: "päivämäärän" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "säännöllinen lauseke",
    email: "sähköpostiosoite",
    url: "URL-osoite",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO-aikaleima",
    date: "ISO-päivämäärä",
    time: "ISO-aika",
    duration: "ISO-kesto",
    ipv4: "IPv4-osoite",
    ipv6: "IPv6-osoite",
    cidrv4: "IPv4-alue",
    cidrv6: "IPv6-alue",
    base64: "base64-koodattu merkkijono",
    base64url: "base64url-koodattu merkkijono",
    json_string: "JSON-merkkijono",
    e164: "E.164-luku",
    jwt: "JWT",
    template_literal: "templaattimerkkijono"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Virheellinen tyyppi: odotettiin instanceof ${issue2.expected}, oli ${received}`;
        }
        return `Virheellinen tyyppi: odotettiin ${expected}, oli ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Virheellinen syöte: täytyy olla ${stringifyPrimitive(issue2.values[0])}`;
        return `Virheellinen valinta: täytyy olla yksi seuraavista: ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Liian suuri: ${sizing.subject} täytyy olla ${adj}${issue2.maximum.toString()} ${sizing.unit}`.trim();
        }
        return `Liian suuri: arvon täytyy olla ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Liian pieni: ${sizing.subject} täytyy olla ${adj}${issue2.minimum.toString()} ${sizing.unit}`.trim();
        }
        return `Liian pieni: arvon täytyy olla ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Virheellinen syöte: täytyy alkaa "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Virheellinen syöte: täytyy loppua "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Virheellinen syöte: täytyy sisältää "${_issue.includes}"`;
        if (_issue.format === "regex") {
          return `Virheellinen syöte: täytyy vastata säännöllistä lauseketta ${_issue.pattern}`;
        }
        return `Virheellinen ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Virheellinen luku: täytyy olla luvun ${issue2.divisor} monikerta`;
      case "unrecognized_keys":
        return `${issue2.keys.length > 1 ? "Tuntemattomat avaimet" : "Tuntematon avain"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return "Virheellinen avain tietueessa";
      case "invalid_union":
        return "Virheellinen unioni";
      case "invalid_element":
        return "Virheellinen arvo joukossa";
      default:
        return `Virheellinen syöte`;
    }
  };
};
function fi_default() {
  return {
    localeError: error14()
  };
}

// node_modules/zod/v4/locales/fr.js
var error15 = () => {
  const Sizable = {
    string: { unit: "caractères", verb: "avoir" },
    file: { unit: "octets", verb: "avoir" },
    array: { unit: "éléments", verb: "avoir" },
    set: { unit: "éléments", verb: "avoir" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "entrée",
    email: "adresse e-mail",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "date et heure ISO",
    date: "date ISO",
    time: "heure ISO",
    duration: "durée ISO",
    ipv4: "adresse IPv4",
    ipv6: "adresse IPv6",
    cidrv4: "plage IPv4",
    cidrv6: "plage IPv6",
    base64: "chaîne encodée en base64",
    base64url: "chaîne encodée en base64url",
    json_string: "chaîne JSON",
    e164: "numéro E.164",
    jwt: "JWT",
    template_literal: "entrée"
  };
  const TypeDictionary = {
    string: "chaîne",
    number: "nombre",
    int: "entier",
    boolean: "booléen",
    bigint: "grand entier",
    symbol: "symbole",
    undefined: "indéfini",
    null: "null",
    never: "jamais",
    void: "vide",
    date: "date",
    array: "tableau",
    object: "objet",
    tuple: "tuple",
    record: "enregistrement",
    map: "carte",
    set: "ensemble",
    file: "fichier",
    nonoptional: "non-optionnel",
    nan: "NaN",
    function: "fonction"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Entrée invalide : instanceof ${issue2.expected} attendu, ${received} reçu`;
        }
        return `Entrée invalide : ${expected} attendu, ${received} reçu`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Entrée invalide : ${stringifyPrimitive(issue2.values[0])} attendu`;
        return `Option invalide : une valeur parmi ${joinValues(issue2.values, "|")} attendue`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Trop grand : ${TypeDictionary[issue2.origin] ?? "valeur"} doit ${sizing.verb} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "élément(s)"}`;
        return `Trop grand : ${TypeDictionary[issue2.origin] ?? "valeur"} doit être ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Trop petit : ${TypeDictionary[issue2.origin] ?? "valeur"} doit ${sizing.verb} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        return `Trop petit : ${TypeDictionary[issue2.origin] ?? "valeur"} doit être ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Chaîne invalide : doit commencer par "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Chaîne invalide : doit se terminer par "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Chaîne invalide : doit inclure "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Chaîne invalide : doit correspondre au modèle ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} invalide`;
      }
      case "not_multiple_of":
        return `Nombre invalide : doit être un multiple de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Clé${issue2.keys.length > 1 ? "s" : ""} non reconnue${issue2.keys.length > 1 ? "s" : ""} : ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Clé invalide dans ${issue2.origin}`;
      case "invalid_union":
        return "Entrée invalide";
      case "invalid_element":
        return `Valeur invalide dans ${issue2.origin}`;
      default:
        return `Entrée invalide`;
    }
  };
};
function fr_default() {
  return {
    localeError: error15()
  };
}

// node_modules/zod/v4/locales/fr-CA.js
var error16 = () => {
  const Sizable = {
    string: { unit: "caractères", verb: "avoir" },
    file: { unit: "octets", verb: "avoir" },
    array: { unit: "éléments", verb: "avoir" },
    set: { unit: "éléments", verb: "avoir" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "entrée",
    email: "adresse courriel",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "date-heure ISO",
    date: "date ISO",
    time: "heure ISO",
    duration: "durée ISO",
    ipv4: "adresse IPv4",
    ipv6: "adresse IPv6",
    cidrv4: "plage IPv4",
    cidrv6: "plage IPv6",
    base64: "chaîne encodée en base64",
    base64url: "chaîne encodée en base64url",
    json_string: "chaîne JSON",
    e164: "numéro E.164",
    jwt: "JWT",
    template_literal: "entrée"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Entrée invalide : attendu instanceof ${issue2.expected}, reçu ${received}`;
        }
        return `Entrée invalide : attendu ${expected}, reçu ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Entrée invalide : attendu ${stringifyPrimitive(issue2.values[0])}`;
        return `Option invalide : attendu l'une des valeurs suivantes ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "≤" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Trop grand : attendu que ${issue2.origin ?? "la valeur"} ait ${adj}${issue2.maximum.toString()} ${sizing.unit}`;
        return `Trop grand : attendu que ${issue2.origin ?? "la valeur"} soit ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? "≥" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Trop petit : attendu que ${issue2.origin} ait ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Trop petit : attendu que ${issue2.origin} soit ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Chaîne invalide : doit commencer par "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Chaîne invalide : doit se terminer par "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Chaîne invalide : doit inclure "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Chaîne invalide : doit correspondre au motif ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} invalide`;
      }
      case "not_multiple_of":
        return `Nombre invalide : doit être un multiple de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Clé${issue2.keys.length > 1 ? "s" : ""} non reconnue${issue2.keys.length > 1 ? "s" : ""} : ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Clé invalide dans ${issue2.origin}`;
      case "invalid_union":
        return "Entrée invalide";
      case "invalid_element":
        return `Valeur invalide dans ${issue2.origin}`;
      default:
        return `Entrée invalide`;
    }
  };
};
function fr_CA_default() {
  return {
    localeError: error16()
  };
}

// node_modules/zod/v4/locales/he.js
var error17 = () => {
  const TypeNames = {
    string: { label: "מחרוזת", gender: "f" },
    number: { label: "מספר", gender: "m" },
    boolean: { label: "ערך בוליאני", gender: "m" },
    bigint: { label: "BigInt", gender: "m" },
    date: { label: "תאריך", gender: "m" },
    array: { label: "מערך", gender: "m" },
    object: { label: "אובייקט", gender: "m" },
    null: { label: "ערך ריק (null)", gender: "m" },
    undefined: { label: "ערך לא מוגדר (undefined)", gender: "m" },
    symbol: { label: "סימבול (Symbol)", gender: "m" },
    function: { label: "פונקציה", gender: "f" },
    map: { label: "מפה (Map)", gender: "f" },
    set: { label: "קבוצה (Set)", gender: "f" },
    file: { label: "קובץ", gender: "m" },
    promise: { label: "Promise", gender: "m" },
    NaN: { label: "NaN", gender: "m" },
    unknown: { label: "ערך לא ידוע", gender: "m" },
    value: { label: "ערך", gender: "m" }
  };
  const Sizable = {
    string: { unit: "תווים", shortLabel: "קצר", longLabel: "ארוך" },
    file: { unit: "בייטים", shortLabel: "קטן", longLabel: "גדול" },
    array: { unit: "פריטים", shortLabel: "קטן", longLabel: "גדול" },
    set: { unit: "פריטים", shortLabel: "קטן", longLabel: "גדול" },
    number: { unit: "", shortLabel: "קטן", longLabel: "גדול" }
    // no unit
  };
  const typeEntry = (t2) => t2 ? TypeNames[t2] : void 0;
  const typeLabel = (t2) => {
    const e = typeEntry(t2);
    if (e)
      return e.label;
    return t2 ?? TypeNames.unknown.label;
  };
  const withDefinite = (t2) => `ה${typeLabel(t2)}`;
  const verbFor = (t2) => {
    const e = typeEntry(t2);
    const gender = e?.gender ?? "m";
    return gender === "f" ? "צריכה להיות" : "צריך להיות";
  };
  const getSizing = (origin) => {
    if (!origin)
      return null;
    return Sizable[origin] ?? null;
  };
  const FormatDictionary = {
    regex: { label: "קלט", gender: "m" },
    email: { label: "כתובת אימייל", gender: "f" },
    url: { label: "כתובת רשת", gender: "f" },
    emoji: { label: "אימוג'י", gender: "m" },
    uuid: { label: "UUID", gender: "m" },
    nanoid: { label: "nanoid", gender: "m" },
    guid: { label: "GUID", gender: "m" },
    cuid: { label: "cuid", gender: "m" },
    cuid2: { label: "cuid2", gender: "m" },
    ulid: { label: "ULID", gender: "m" },
    xid: { label: "XID", gender: "m" },
    ksuid: { label: "KSUID", gender: "m" },
    datetime: { label: "תאריך וזמן ISO", gender: "m" },
    date: { label: "תאריך ISO", gender: "m" },
    time: { label: "זמן ISO", gender: "m" },
    duration: { label: "משך זמן ISO", gender: "m" },
    ipv4: { label: "כתובת IPv4", gender: "f" },
    ipv6: { label: "כתובת IPv6", gender: "f" },
    cidrv4: { label: "טווח IPv4", gender: "m" },
    cidrv6: { label: "טווח IPv6", gender: "m" },
    base64: { label: "מחרוזת בבסיס 64", gender: "f" },
    base64url: { label: "מחרוזת בבסיס 64 לכתובות רשת", gender: "f" },
    json_string: { label: "מחרוזת JSON", gender: "f" },
    e164: { label: "מספר E.164", gender: "m" },
    jwt: { label: "JWT", gender: "m" },
    ends_with: { label: "קלט", gender: "m" },
    includes: { label: "קלט", gender: "m" },
    lowercase: { label: "קלט", gender: "m" },
    starts_with: { label: "קלט", gender: "m" },
    uppercase: { label: "קלט", gender: "m" }
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expectedKey = issue2.expected;
        const expected = TypeDictionary[expectedKey ?? ""] ?? typeLabel(expectedKey);
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? TypeNames[receivedType]?.label ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `קלט לא תקין: צריך להיות instanceof ${issue2.expected}, התקבל ${received}`;
        }
        return `קלט לא תקין: צריך להיות ${expected}, התקבל ${received}`;
      }
      case "invalid_value": {
        if (issue2.values.length === 1) {
          return `ערך לא תקין: הערך חייב להיות ${stringifyPrimitive(issue2.values[0])}`;
        }
        const stringified = issue2.values.map((v) => stringifyPrimitive(v));
        if (issue2.values.length === 2) {
          return `ערך לא תקין: האפשרויות המתאימות הן ${stringified[0]} או ${stringified[1]}`;
        }
        const lastValue = stringified[stringified.length - 1];
        const restValues = stringified.slice(0, -1).join(", ");
        return `ערך לא תקין: האפשרויות המתאימות הן ${restValues} או ${lastValue}`;
      }
      case "too_big": {
        const sizing = getSizing(issue2.origin);
        const subject = withDefinite(issue2.origin ?? "value");
        if (issue2.origin === "string") {
          return `${sizing?.longLabel ?? "ארוך"} מדי: ${subject} צריכה להכיל ${issue2.maximum.toString()} ${sizing?.unit ?? ""} ${issue2.inclusive ? "או פחות" : "לכל היותר"}`.trim();
        }
        if (issue2.origin === "number") {
          const comparison = issue2.inclusive ? `קטן או שווה ל-${issue2.maximum}` : `קטן מ-${issue2.maximum}`;
          return `גדול מדי: ${subject} צריך להיות ${comparison}`;
        }
        if (issue2.origin === "array" || issue2.origin === "set") {
          const verb = issue2.origin === "set" ? "צריכה" : "צריך";
          const comparison = issue2.inclusive ? `${issue2.maximum} ${sizing?.unit ?? ""} או פחות` : `פחות מ-${issue2.maximum} ${sizing?.unit ?? ""}`;
          return `גדול מדי: ${subject} ${verb} להכיל ${comparison}`.trim();
        }
        const adj = issue2.inclusive ? "<=" : "<";
        const be = verbFor(issue2.origin ?? "value");
        if (sizing?.unit) {
          return `${sizing.longLabel} מדי: ${subject} ${be} ${adj}${issue2.maximum.toString()} ${sizing.unit}`;
        }
        return `${sizing?.longLabel ?? "גדול"} מדי: ${subject} ${be} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const sizing = getSizing(issue2.origin);
        const subject = withDefinite(issue2.origin ?? "value");
        if (issue2.origin === "string") {
          return `${sizing?.shortLabel ?? "קצר"} מדי: ${subject} צריכה להכיל ${issue2.minimum.toString()} ${sizing?.unit ?? ""} ${issue2.inclusive ? "או יותר" : "לפחות"}`.trim();
        }
        if (issue2.origin === "number") {
          const comparison = issue2.inclusive ? `גדול או שווה ל-${issue2.minimum}` : `גדול מ-${issue2.minimum}`;
          return `קטן מדי: ${subject} צריך להיות ${comparison}`;
        }
        if (issue2.origin === "array" || issue2.origin === "set") {
          const verb = issue2.origin === "set" ? "צריכה" : "צריך";
          if (issue2.minimum === 1 && issue2.inclusive) {
            const singularPhrase = issue2.origin === "set" ? "לפחות פריט אחד" : "לפחות פריט אחד";
            return `קטן מדי: ${subject} ${verb} להכיל ${singularPhrase}`;
          }
          const comparison = issue2.inclusive ? `${issue2.minimum} ${sizing?.unit ?? ""} או יותר` : `יותר מ-${issue2.minimum} ${sizing?.unit ?? ""}`;
          return `קטן מדי: ${subject} ${verb} להכיל ${comparison}`.trim();
        }
        const adj = issue2.inclusive ? ">=" : ">";
        const be = verbFor(issue2.origin ?? "value");
        if (sizing?.unit) {
          return `${sizing.shortLabel} מדי: ${subject} ${be} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `${sizing?.shortLabel ?? "קטן"} מדי: ${subject} ${be} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `המחרוזת חייבת להתחיל ב "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `המחרוזת חייבת להסתיים ב "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `המחרוזת חייבת לכלול "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `המחרוזת חייבת להתאים לתבנית ${_issue.pattern}`;
        const nounEntry = FormatDictionary[_issue.format];
        const noun = nounEntry?.label ?? _issue.format;
        const gender = nounEntry?.gender ?? "m";
        const adjective = gender === "f" ? "תקינה" : "תקין";
        return `${noun} לא ${adjective}`;
      }
      case "not_multiple_of":
        return `מספר לא תקין: חייב להיות מכפלה של ${issue2.divisor}`;
      case "unrecognized_keys":
        return `מפתח${issue2.keys.length > 1 ? "ות" : ""} לא מזוה${issue2.keys.length > 1 ? "ים" : "ה"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key": {
        return `שדה לא תקין באובייקט`;
      }
      case "invalid_union":
        return "קלט לא תקין";
      case "invalid_element": {
        const place = withDefinite(issue2.origin ?? "array");
        return `ערך לא תקין ב${place}`;
      }
      default:
        return `קלט לא תקין`;
    }
  };
};
function he_default() {
  return {
    localeError: error17()
  };
}

// node_modules/zod/v4/locales/hr.js
var error18 = () => {
  const Sizable = {
    string: { unit: "znakova", verb: "imati" },
    file: { unit: "bajtova", verb: "imati" },
    array: { unit: "stavki", verb: "imati" },
    set: { unit: "stavki", verb: "imati" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "unos",
    email: "email adresa",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datum i vrijeme",
    date: "ISO datum",
    time: "ISO vrijeme",
    duration: "ISO trajanje",
    ipv4: "IPv4 adresa",
    ipv6: "IPv6 adresa",
    cidrv4: "IPv4 raspon",
    cidrv6: "IPv6 raspon",
    base64: "base64 kodirani tekst",
    base64url: "base64url kodirani tekst",
    json_string: "JSON tekst",
    e164: "E.164 broj",
    jwt: "JWT",
    template_literal: "unos"
  };
  const TypeDictionary = {
    nan: "NaN",
    string: "tekst",
    number: "broj",
    boolean: "boolean",
    array: "niz",
    object: "objekt",
    set: "skup",
    file: "datoteka",
    date: "datum",
    bigint: "bigint",
    symbol: "simbol",
    undefined: "undefined",
    null: "null",
    function: "funkcija",
    map: "mapa"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Neispravan unos: očekuje se instanceof ${issue2.expected}, a primljeno je ${received}`;
        }
        return `Neispravan unos: očekuje se ${expected}, a primljeno je ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Neispravna vrijednost: očekivano ${stringifyPrimitive(issue2.values[0])}`;
        return `Neispravna opcija: očekivano jedno od ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        if (sizing)
          return `Preveliko: očekivano da ${origin ?? "vrijednost"} ima ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elemenata"}`;
        return `Preveliko: očekivano da ${origin ?? "vrijednost"} bude ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        if (sizing) {
          return `Premalo: očekivano da ${origin} ima ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Premalo: očekivano da ${origin} bude ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Neispravan tekst: mora započinjati s "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Neispravan tekst: mora završavati s "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Neispravan tekst: mora sadržavati "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Neispravan tekst: mora odgovarati uzorku ${_issue.pattern}`;
        return `Neispravna ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Neispravan broj: mora biti višekratnik od ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Neprepoznat${issue2.keys.length > 1 ? "i ključevi" : " ključ"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Neispravan ključ u ${TypeDictionary[issue2.origin] ?? issue2.origin}`;
      case "invalid_union":
        return "Neispravan unos";
      case "invalid_element":
        return `Neispravna vrijednost u ${TypeDictionary[issue2.origin] ?? issue2.origin}`;
      default:
        return `Neispravan unos`;
    }
  };
};
function hr_default() {
  return {
    localeError: error18()
  };
}

// node_modules/zod/v4/locales/hu.js
var error19 = () => {
  const Sizable = {
    string: { unit: "karakter", verb: "legyen" },
    file: { unit: "byte", verb: "legyen" },
    array: { unit: "elem", verb: "legyen" },
    set: { unit: "elem", verb: "legyen" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "bemenet",
    email: "email cím",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO időbélyeg",
    date: "ISO dátum",
    time: "ISO idő",
    duration: "ISO időintervallum",
    ipv4: "IPv4 cím",
    ipv6: "IPv6 cím",
    cidrv4: "IPv4 tartomány",
    cidrv6: "IPv6 tartomány",
    base64: "base64-kódolt string",
    base64url: "base64url-kódolt string",
    json_string: "JSON string",
    e164: "E.164 szám",
    jwt: "JWT",
    template_literal: "bemenet"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "szám",
    array: "tömb"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Érvénytelen bemenet: a várt érték instanceof ${issue2.expected}, a kapott érték ${received}`;
        }
        return `Érvénytelen bemenet: a várt érték ${expected}, a kapott érték ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Érvénytelen bemenet: a várt érték ${stringifyPrimitive(issue2.values[0])}`;
        return `Érvénytelen opció: valamelyik érték várt ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Túl nagy: ${issue2.origin ?? "érték"} mérete túl nagy ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elem"}`;
        return `Túl nagy: a bemeneti érték ${issue2.origin ?? "érték"} túl nagy: ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Túl kicsi: a bemeneti érték ${issue2.origin} mérete túl kicsi ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Túl kicsi: a bemeneti érték ${issue2.origin} túl kicsi ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Érvénytelen string: "${_issue.prefix}" értékkel kell kezdődnie`;
        if (_issue.format === "ends_with")
          return `Érvénytelen string: "${_issue.suffix}" értékkel kell végződnie`;
        if (_issue.format === "includes")
          return `Érvénytelen string: "${_issue.includes}" értéket kell tartalmaznia`;
        if (_issue.format === "regex")
          return `Érvénytelen string: ${_issue.pattern} mintának kell megfelelnie`;
        return `Érvénytelen ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Érvénytelen szám: ${issue2.divisor} többszörösének kell lennie`;
      case "unrecognized_keys":
        return `Ismeretlen kulcs${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Érvénytelen kulcs ${issue2.origin}`;
      case "invalid_union":
        return "Érvénytelen bemenet";
      case "invalid_element":
        return `Érvénytelen érték: ${issue2.origin}`;
      default:
        return `Érvénytelen bemenet`;
    }
  };
};
function hu_default() {
  return {
    localeError: error19()
  };
}

// node_modules/zod/v4/locales/hy.js
function getArmenianPlural(count, one, many) {
  return Math.abs(count) === 1 ? one : many;
}
function withDefiniteArticle(word) {
  if (!word)
    return "";
  const vowels = ["ա", "ե", "ը", "ի", "ո", "ու", "օ"];
  const lastChar = word[word.length - 1];
  return word + (vowels.includes(lastChar) ? "ն" : "ը");
}
var error20 = () => {
  const Sizable = {
    string: {
      unit: {
        one: "նշան",
        many: "նշաններ"
      },
      verb: "ունենալ"
    },
    file: {
      unit: {
        one: "բայթ",
        many: "բայթեր"
      },
      verb: "ունենալ"
    },
    array: {
      unit: {
        one: "տարր",
        many: "տարրեր"
      },
      verb: "ունենալ"
    },
    set: {
      unit: {
        one: "տարր",
        many: "տարրեր"
      },
      verb: "ունենալ"
    }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "մուտք",
    email: "էլ. հասցե",
    url: "URL",
    emoji: "էմոջի",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO ամսաթիվ և ժամ",
    date: "ISO ամսաթիվ",
    time: "ISO ժամ",
    duration: "ISO տևողություն",
    ipv4: "IPv4 հասցե",
    ipv6: "IPv6 հասցե",
    cidrv4: "IPv4 միջակայք",
    cidrv6: "IPv6 միջակայք",
    base64: "base64 ձևաչափով տող",
    base64url: "base64url ձևաչափով տող",
    json_string: "JSON տող",
    e164: "E.164 համար",
    jwt: "JWT",
    template_literal: "մուտք"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "թիվ",
    array: "զանգված"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Սխալ մուտքագրում․ սպասվում էր instanceof ${issue2.expected}, ստացվել է ${received}`;
        }
        return `Սխալ մուտքագրում․ սպասվում էր ${expected}, ստացվել է ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Սխալ մուտքագրում․ սպասվում էր ${stringifyPrimitive(issue2.values[1])}`;
        return `Սխալ տարբերակ․ սպասվում էր հետևյալներից մեկը՝ ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          const maxValue = Number(issue2.maximum);
          const unit = getArmenianPlural(maxValue, sizing.unit.one, sizing.unit.many);
          return `Չափազանց մեծ արժեք․ սպասվում է, որ ${withDefiniteArticle(issue2.origin ?? "արժեք")} կունենա ${adj}${issue2.maximum.toString()} ${unit}`;
        }
        return `Չափազանց մեծ արժեք․ սպասվում է, որ ${withDefiniteArticle(issue2.origin ?? "արժեք")} լինի ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          const minValue = Number(issue2.minimum);
          const unit = getArmenianPlural(minValue, sizing.unit.one, sizing.unit.many);
          return `Չափազանց փոքր արժեք․ սպասվում է, որ ${withDefiniteArticle(issue2.origin)} կունենա ${adj}${issue2.minimum.toString()} ${unit}`;
        }
        return `Չափազանց փոքր արժեք․ սպասվում է, որ ${withDefiniteArticle(issue2.origin)} լինի ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Սխալ տող․ պետք է սկսվի "${_issue.prefix}"-ով`;
        if (_issue.format === "ends_with")
          return `Սխալ տող․ պետք է ավարտվի "${_issue.suffix}"-ով`;
        if (_issue.format === "includes")
          return `Սխալ տող․ պետք է պարունակի "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Սխալ տող․ պետք է համապատասխանի ${_issue.pattern} ձևաչափին`;
        return `Սխալ ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Սխալ թիվ․ պետք է բազմապատիկ լինի ${issue2.divisor}-ի`;
      case "unrecognized_keys":
        return `Չճանաչված բանալի${issue2.keys.length > 1 ? "ներ" : ""}. ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Սխալ բանալի ${withDefiniteArticle(issue2.origin)}-ում`;
      case "invalid_union":
        return "Սխալ մուտքագրում";
      case "invalid_element":
        return `Սխալ արժեք ${withDefiniteArticle(issue2.origin)}-ում`;
      default:
        return `Սխալ մուտքագրում`;
    }
  };
};
function hy_default() {
  return {
    localeError: error20()
  };
}

// node_modules/zod/v4/locales/id.js
var error21 = () => {
  const Sizable = {
    string: { unit: "karakter", verb: "memiliki" },
    file: { unit: "byte", verb: "memiliki" },
    array: { unit: "item", verb: "memiliki" },
    set: { unit: "item", verb: "memiliki" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "alamat email",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "tanggal dan waktu format ISO",
    date: "tanggal format ISO",
    time: "jam format ISO",
    duration: "durasi format ISO",
    ipv4: "alamat IPv4",
    ipv6: "alamat IPv6",
    cidrv4: "rentang alamat IPv4",
    cidrv6: "rentang alamat IPv6",
    base64: "string dengan enkode base64",
    base64url: "string dengan enkode base64url",
    json_string: "string JSON",
    e164: "angka E.164",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Input tidak valid: diharapkan instanceof ${issue2.expected}, diterima ${received}`;
        }
        return `Input tidak valid: diharapkan ${expected}, diterima ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Input tidak valid: diharapkan ${stringifyPrimitive(issue2.values[0])}`;
        return `Pilihan tidak valid: diharapkan salah satu dari ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Terlalu besar: diharapkan ${issue2.origin ?? "value"} memiliki ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elemen"}`;
        return `Terlalu besar: diharapkan ${issue2.origin ?? "value"} menjadi ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Terlalu kecil: diharapkan ${issue2.origin} memiliki ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Terlalu kecil: diharapkan ${issue2.origin} menjadi ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `String tidak valid: harus dimulai dengan "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `String tidak valid: harus berakhir dengan "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `String tidak valid: harus menyertakan "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `String tidak valid: harus sesuai pola ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} tidak valid`;
      }
      case "not_multiple_of":
        return `Angka tidak valid: harus kelipatan dari ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Kunci tidak dikenali ${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Kunci tidak valid di ${issue2.origin}`;
      case "invalid_union":
        return "Input tidak valid";
      case "invalid_element":
        return `Nilai tidak valid di ${issue2.origin}`;
      default:
        return `Input tidak valid`;
    }
  };
};
function id_default() {
  return {
    localeError: error21()
  };
}

// node_modules/zod/v4/locales/is.js
var error22 = () => {
  const Sizable = {
    string: { unit: "stafi", verb: "að hafa" },
    file: { unit: "bæti", verb: "að hafa" },
    array: { unit: "hluti", verb: "að hafa" },
    set: { unit: "hluti", verb: "að hafa" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "gildi",
    email: "netfang",
    url: "vefslóð",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO dagsetning og tími",
    date: "ISO dagsetning",
    time: "ISO tími",
    duration: "ISO tímalengd",
    ipv4: "IPv4 address",
    ipv6: "IPv6 address",
    cidrv4: "IPv4 range",
    cidrv6: "IPv6 range",
    base64: "base64-encoded strengur",
    base64url: "base64url-encoded strengur",
    json_string: "JSON strengur",
    e164: "E.164 tölugildi",
    jwt: "JWT",
    template_literal: "gildi"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "númer",
    array: "fylki"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Rangt gildi: Þú slóst inn ${received} þar sem á að vera instanceof ${issue2.expected}`;
        }
        return `Rangt gildi: Þú slóst inn ${received} þar sem á að vera ${expected}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Rangt gildi: gert ráð fyrir ${stringifyPrimitive(issue2.values[0])}`;
        return `Ógilt val: má vera eitt af eftirfarandi ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Of stórt: gert er ráð fyrir að ${issue2.origin ?? "gildi"} hafi ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "hluti"}`;
        return `Of stórt: gert er ráð fyrir að ${issue2.origin ?? "gildi"} sé ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Of lítið: gert er ráð fyrir að ${issue2.origin} hafi ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Of lítið: gert er ráð fyrir að ${issue2.origin} sé ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Ógildur strengur: verður að byrja á "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Ógildur strengur: verður að enda á "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Ógildur strengur: verður að innihalda "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Ógildur strengur: verður að fylgja mynstri ${_issue.pattern}`;
        return `Rangt ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Röng tala: verður að vera margfeldi af ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Óþekkt ${issue2.keys.length > 1 ? "ir lyklar" : "ur lykill"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Rangur lykill í ${issue2.origin}`;
      case "invalid_union":
        return "Rangt gildi";
      case "invalid_element":
        return `Rangt gildi í ${issue2.origin}`;
      default:
        return `Rangt gildi`;
    }
  };
};
function is_default() {
  return {
    localeError: error22()
  };
}

// node_modules/zod/v4/locales/it.js
var error23 = () => {
  const Sizable = {
    string: { unit: "caratteri", verb: "avere" },
    file: { unit: "byte", verb: "avere" },
    array: { unit: "elementi", verb: "avere" },
    set: { unit: "elementi", verb: "avere" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "indirizzo email",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "data e ora ISO",
    date: "data ISO",
    time: "ora ISO",
    duration: "durata ISO",
    ipv4: "indirizzo IPv4",
    ipv6: "indirizzo IPv6",
    cidrv4: "intervallo IPv4",
    cidrv6: "intervallo IPv6",
    base64: "stringa codificata in base64",
    base64url: "URL codificata in base64",
    json_string: "stringa JSON",
    e164: "numero E.164",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "numero",
    array: "vettore"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Input non valido: atteso instanceof ${issue2.expected}, ricevuto ${received}`;
        }
        return `Input non valido: atteso ${expected}, ricevuto ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Input non valido: atteso ${stringifyPrimitive(issue2.values[0])}`;
        return `Opzione non valida: atteso uno tra ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Troppo grande: ${issue2.origin ?? "valore"} deve avere ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementi"}`;
        return `Troppo grande: ${issue2.origin ?? "valore"} deve essere ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Troppo piccolo: ${issue2.origin} deve avere ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Troppo piccolo: ${issue2.origin} deve essere ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Stringa non valida: deve iniziare con "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Stringa non valida: deve terminare con "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Stringa non valida: deve includere "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Stringa non valida: deve corrispondere al pattern ${_issue.pattern}`;
        return `Input non valido: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Numero non valido: deve essere un multiplo di ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Chiav${issue2.keys.length > 1 ? "i" : "e"} non riconosciut${issue2.keys.length > 1 ? "e" : "a"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Chiave non valida in ${issue2.origin}`;
      case "invalid_union":
        return "Input non valido";
      case "invalid_element":
        return `Valore non valido in ${issue2.origin}`;
      default:
        return `Input non valido`;
    }
  };
};
function it_default() {
  return {
    localeError: error23()
  };
}

// node_modules/zod/v4/locales/ja.js
var error24 = () => {
  const Sizable = {
    string: { unit: "文字", verb: "である" },
    file: { unit: "バイト", verb: "である" },
    array: { unit: "要素", verb: "である" },
    set: { unit: "要素", verb: "である" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "入力値",
    email: "メールアドレス",
    url: "URL",
    emoji: "絵文字",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO日時",
    date: "ISO日付",
    time: "ISO時刻",
    duration: "ISO期間",
    ipv4: "IPv4アドレス",
    ipv6: "IPv6アドレス",
    cidrv4: "IPv4範囲",
    cidrv6: "IPv6範囲",
    base64: "base64エンコード文字列",
    base64url: "base64urlエンコード文字列",
    json_string: "JSON文字列",
    e164: "E.164番号",
    jwt: "JWT",
    template_literal: "入力値"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "数値",
    array: "配列"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `無効な入力: instanceof ${issue2.expected}が期待されましたが、${received}が入力されました`;
        }
        return `無効な入力: ${expected}が期待されましたが、${received}が入力されました`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `無効な入力: ${stringifyPrimitive(issue2.values[0])}が期待されました`;
        return `無効な選択: ${joinValues(issue2.values, "、")}のいずれかである必要があります`;
      case "too_big": {
        const adj = issue2.inclusive ? "以下である" : "より小さい";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `大きすぎる値: ${issue2.origin ?? "値"}は${issue2.maximum.toString()}${sizing.unit ?? "要素"}${adj}必要があります`;
        return `大きすぎる値: ${issue2.origin ?? "値"}は${issue2.maximum.toString()}${adj}必要があります`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? "以上である" : "より大きい";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `小さすぎる値: ${issue2.origin}は${issue2.minimum.toString()}${sizing.unit}${adj}必要があります`;
        return `小さすぎる値: ${issue2.origin}は${issue2.minimum.toString()}${adj}必要があります`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `無効な文字列: "${_issue.prefix}"で始まる必要があります`;
        if (_issue.format === "ends_with")
          return `無効な文字列: "${_issue.suffix}"で終わる必要があります`;
        if (_issue.format === "includes")
          return `無効な文字列: "${_issue.includes}"を含む必要があります`;
        if (_issue.format === "regex")
          return `無効な文字列: パターン${_issue.pattern}に一致する必要があります`;
        return `無効な${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `無効な数値: ${issue2.divisor}の倍数である必要があります`;
      case "unrecognized_keys":
        return `認識されていないキー${issue2.keys.length > 1 ? "群" : ""}: ${joinValues(issue2.keys, "、")}`;
      case "invalid_key":
        return `${issue2.origin}内の無効なキー`;
      case "invalid_union":
        return "無効な入力";
      case "invalid_element":
        return `${issue2.origin}内の無効な値`;
      default:
        return `無効な入力`;
    }
  };
};
function ja_default() {
  return {
    localeError: error24()
  };
}

// node_modules/zod/v4/locales/ka.js
var error25 = () => {
  const Sizable = {
    string: { unit: "სიმბოლო", verb: "უნდა შეიცავდეს" },
    file: { unit: "ბაიტი", verb: "უნდა შეიცავდეს" },
    array: { unit: "ელემენტი", verb: "უნდა შეიცავდეს" },
    set: { unit: "ელემენტი", verb: "უნდა შეიცავდეს" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "შეყვანა",
    email: "ელ-ფოსტის მისამართი",
    url: "URL",
    emoji: "ემოჯი",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "თარიღი-დრო",
    date: "თარიღი",
    time: "დრო",
    duration: "ხანგრძლივობა",
    ipv4: "IPv4 მისამართი",
    ipv6: "IPv6 მისამართი",
    cidrv4: "IPv4 დიაპაზონი",
    cidrv6: "IPv6 დიაპაზონი",
    base64: "base64-კოდირებული ველი",
    base64url: "base64url-კოდირებული ველი",
    json_string: "JSON ველი",
    e164: "E.164 ნომერი",
    jwt: "JWT",
    template_literal: "შეყვანა"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "რიცხვი",
    string: "ველი",
    boolean: "ბულეანი",
    function: "ფუნქცია",
    array: "მასივი"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `არასწორი შეყვანა: მოსალოდნელი instanceof ${issue2.expected}, მიღებული ${received}`;
        }
        return `არასწორი შეყვანა: მოსალოდნელი ${expected}, მიღებული ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `არასწორი შეყვანა: მოსალოდნელი ${stringifyPrimitive(issue2.values[0])}`;
        return `არასწორი ვარიანტი: მოსალოდნელია ერთ-ერთი ${joinValues(issue2.values, "|")}-დან`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `ზედმეტად დიდი: მოსალოდნელი ${issue2.origin ?? "მნიშვნელობა"} ${sizing.verb} ${adj}${issue2.maximum.toString()} ${sizing.unit}`;
        return `ზედმეტად დიდი: მოსალოდნელი ${issue2.origin ?? "მნიშვნელობა"} იყოს ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `ზედმეტად პატარა: მოსალოდნელი ${issue2.origin} ${sizing.verb} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `ზედმეტად პატარა: მოსალოდნელი ${issue2.origin} იყოს ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `არასწორი ველი: უნდა იწყებოდეს "${_issue.prefix}"-ით`;
        }
        if (_issue.format === "ends_with")
          return `არასწორი ველი: უნდა მთავრდებოდეს "${_issue.suffix}"-ით`;
        if (_issue.format === "includes")
          return `არასწორი ველი: უნდა შეიცავდეს "${_issue.includes}"-ს`;
        if (_issue.format === "regex")
          return `არასწორი ველი: უნდა შეესაბამებოდეს შაბლონს ${_issue.pattern}`;
        return `არასწორი ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `არასწორი რიცხვი: უნდა იყოს ${issue2.divisor}-ის ჯერადი`;
      case "unrecognized_keys":
        return `უცნობი გასაღებ${issue2.keys.length > 1 ? "ები" : "ი"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `არასწორი გასაღები ${issue2.origin}-ში`;
      case "invalid_union":
        return "არასწორი შეყვანა";
      case "invalid_element":
        return `არასწორი მნიშვნელობა ${issue2.origin}-ში`;
      default:
        return `არასწორი შეყვანა`;
    }
  };
};
function ka_default() {
  return {
    localeError: error25()
  };
}

// node_modules/zod/v4/locales/km.js
var error26 = () => {
  const Sizable = {
    string: { unit: "តួអក្សរ", verb: "គួរមាន" },
    file: { unit: "បៃ", verb: "គួរមាន" },
    array: { unit: "ធាតុ", verb: "គួរមាន" },
    set: { unit: "ធាតុ", verb: "គួរមាន" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ទិន្នន័យបញ្ចូល",
    email: "អាសយដ្ឋានអ៊ីមែល",
    url: "URL",
    emoji: "សញ្ញាអារម្មណ៍",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "កាលបរិច្ឆេទ និងម៉ោង ISO",
    date: "កាលបរិច្ឆេទ ISO",
    time: "ម៉ោង ISO",
    duration: "រយៈពេល ISO",
    ipv4: "អាសយដ្ឋាន IPv4",
    ipv6: "អាសយដ្ឋាន IPv6",
    cidrv4: "ដែនអាសយដ្ឋាន IPv4",
    cidrv6: "ដែនអាសយដ្ឋាន IPv6",
    base64: "ខ្សែអក្សរអ៊ិកូដ base64",
    base64url: "ខ្សែអក្សរអ៊ិកូដ base64url",
    json_string: "ខ្សែអក្សរ JSON",
    e164: "លេខ E.164",
    jwt: "JWT",
    template_literal: "ទិន្នន័យបញ្ចូល"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "លេខ",
    array: "អារេ (Array)",
    null: "គ្មានតម្លៃ (null)"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `ទិន្នន័យបញ្ចូលមិនត្រឹមត្រូវ៖ ត្រូវការ instanceof ${issue2.expected} ប៉ុន្តែទទួលបាន ${received}`;
        }
        return `ទិន្នន័យបញ្ចូលមិនត្រឹមត្រូវ៖ ត្រូវការ ${expected} ប៉ុន្តែទទួលបាន ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `ទិន្នន័យបញ្ចូលមិនត្រឹមត្រូវ៖ ត្រូវការ ${stringifyPrimitive(issue2.values[0])}`;
        return `ជម្រើសមិនត្រឹមត្រូវ៖ ត្រូវជាមួយក្នុងចំណោម ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `ធំពេក៖ ត្រូវការ ${issue2.origin ?? "តម្លៃ"} ${adj} ${issue2.maximum.toString()} ${sizing.unit ?? "ធាតុ"}`;
        return `ធំពេក៖ ត្រូវការ ${issue2.origin ?? "តម្លៃ"} ${adj} ${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `តូចពេក៖ ត្រូវការ ${issue2.origin} ${adj} ${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `តូចពេក៖ ត្រូវការ ${issue2.origin} ${adj} ${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `ខ្សែអក្សរមិនត្រឹមត្រូវ៖ ត្រូវចាប់ផ្តើមដោយ "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `ខ្សែអក្សរមិនត្រឹមត្រូវ៖ ត្រូវបញ្ចប់ដោយ "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `ខ្សែអក្សរមិនត្រឹមត្រូវ៖ ត្រូវមាន "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `ខ្សែអក្សរមិនត្រឹមត្រូវ៖ ត្រូវតែផ្គូផ្គងនឹងទម្រង់ដែលបានកំណត់ ${_issue.pattern}`;
        return `មិនត្រឹមត្រូវ៖ ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `លេខមិនត្រឹមត្រូវ៖ ត្រូវតែជាពហុគុណនៃ ${issue2.divisor}`;
      case "unrecognized_keys":
        return `រកឃើញសោមិនស្គាល់៖ ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `សោមិនត្រឹមត្រូវនៅក្នុង ${issue2.origin}`;
      case "invalid_union":
        return `ទិន្នន័យមិនត្រឹមត្រូវ`;
      case "invalid_element":
        return `ទិន្នន័យមិនត្រឹមត្រូវនៅក្នុង ${issue2.origin}`;
      default:
        return `ទិន្នន័យមិនត្រឹមត្រូវ`;
    }
  };
};
function km_default() {
  return {
    localeError: error26()
  };
}

// node_modules/zod/v4/locales/kh.js
function kh_default() {
  return km_default();
}

// node_modules/zod/v4/locales/ko.js
var error27 = () => {
  const Sizable = {
    string: { unit: "문자", verb: "to have" },
    file: { unit: "바이트", verb: "to have" },
    array: { unit: "개", verb: "to have" },
    set: { unit: "개", verb: "to have" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "입력",
    email: "이메일 주소",
    url: "URL",
    emoji: "이모지",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO 날짜시간",
    date: "ISO 날짜",
    time: "ISO 시간",
    duration: "ISO 기간",
    ipv4: "IPv4 주소",
    ipv6: "IPv6 주소",
    cidrv4: "IPv4 범위",
    cidrv6: "IPv6 범위",
    base64: "base64 인코딩 문자열",
    base64url: "base64url 인코딩 문자열",
    json_string: "JSON 문자열",
    e164: "E.164 번호",
    jwt: "JWT",
    template_literal: "입력"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `잘못된 입력: 예상 타입은 instanceof ${issue2.expected}, 받은 타입은 ${received}입니다`;
        }
        return `잘못된 입력: 예상 타입은 ${expected}, 받은 타입은 ${received}입니다`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `잘못된 입력: 값은 ${stringifyPrimitive(issue2.values[0])} 이어야 합니다`;
        return `잘못된 옵션: ${joinValues(issue2.values, "또는 ")} 중 하나여야 합니다`;
      case "too_big": {
        const adj = issue2.inclusive ? "이하" : "미만";
        const suffix = adj === "미만" ? "이어야 합니다" : "여야 합니다";
        const sizing = getSizing(issue2.origin);
        const unit = sizing?.unit ?? "요소";
        if (sizing)
          return `${issue2.origin ?? "값"}이 너무 큽니다: ${issue2.maximum.toString()}${unit} ${adj}${suffix}`;
        return `${issue2.origin ?? "값"}이 너무 큽니다: ${issue2.maximum.toString()} ${adj}${suffix}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? "이상" : "초과";
        const suffix = adj === "이상" ? "이어야 합니다" : "여야 합니다";
        const sizing = getSizing(issue2.origin);
        const unit = sizing?.unit ?? "요소";
        if (sizing) {
          return `${issue2.origin ?? "값"}이 너무 작습니다: ${issue2.minimum.toString()}${unit} ${adj}${suffix}`;
        }
        return `${issue2.origin ?? "값"}이 너무 작습니다: ${issue2.minimum.toString()} ${adj}${suffix}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `잘못된 문자열: "${_issue.prefix}"(으)로 시작해야 합니다`;
        }
        if (_issue.format === "ends_with")
          return `잘못된 문자열: "${_issue.suffix}"(으)로 끝나야 합니다`;
        if (_issue.format === "includes")
          return `잘못된 문자열: "${_issue.includes}"을(를) 포함해야 합니다`;
        if (_issue.format === "regex")
          return `잘못된 문자열: 정규식 ${_issue.pattern} 패턴과 일치해야 합니다`;
        return `잘못된 ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `잘못된 숫자: ${issue2.divisor}의 배수여야 합니다`;
      case "unrecognized_keys":
        return `인식할 수 없는 키: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `잘못된 키: ${issue2.origin}`;
      case "invalid_union":
        return `잘못된 입력`;
      case "invalid_element":
        return `잘못된 값: ${issue2.origin}`;
      default:
        return `잘못된 입력`;
    }
  };
};
function ko_default() {
  return {
    localeError: error27()
  };
}

// node_modules/zod/v4/locales/lt.js
var capitalizeFirstCharacter = (text) => {
  return text.charAt(0).toUpperCase() + text.slice(1);
};
function getUnitTypeFromNumber(number4) {
  const abs = Math.abs(number4);
  const last = abs % 10;
  const last2 = abs % 100;
  if (last2 >= 11 && last2 <= 19 || last === 0)
    return "many";
  if (last === 1)
    return "one";
  return "few";
}
var error28 = () => {
  const Sizable = {
    string: {
      unit: {
        one: "simbolis",
        few: "simboliai",
        many: "simbolių"
      },
      verb: {
        smaller: {
          inclusive: "turi būti ne ilgesnė kaip",
          notInclusive: "turi būti trumpesnė kaip"
        },
        bigger: {
          inclusive: "turi būti ne trumpesnė kaip",
          notInclusive: "turi būti ilgesnė kaip"
        }
      }
    },
    file: {
      unit: {
        one: "baitas",
        few: "baitai",
        many: "baitų"
      },
      verb: {
        smaller: {
          inclusive: "turi būti ne didesnis kaip",
          notInclusive: "turi būti mažesnis kaip"
        },
        bigger: {
          inclusive: "turi būti ne mažesnis kaip",
          notInclusive: "turi būti didesnis kaip"
        }
      }
    },
    array: {
      unit: {
        one: "elementą",
        few: "elementus",
        many: "elementų"
      },
      verb: {
        smaller: {
          inclusive: "turi turėti ne daugiau kaip",
          notInclusive: "turi turėti mažiau kaip"
        },
        bigger: {
          inclusive: "turi turėti ne mažiau kaip",
          notInclusive: "turi turėti daugiau kaip"
        }
      }
    },
    set: {
      unit: {
        one: "elementą",
        few: "elementus",
        many: "elementų"
      },
      verb: {
        smaller: {
          inclusive: "turi turėti ne daugiau kaip",
          notInclusive: "turi turėti mažiau kaip"
        },
        bigger: {
          inclusive: "turi turėti ne mažiau kaip",
          notInclusive: "turi turėti daugiau kaip"
        }
      }
    }
  };
  function getSizing(origin, unitType, inclusive, targetShouldBe) {
    const result = Sizable[origin] ?? null;
    if (result === null)
      return result;
    return {
      unit: result.unit[unitType],
      verb: result.verb[targetShouldBe][inclusive ? "inclusive" : "notInclusive"]
    };
  }
  const FormatDictionary = {
    regex: "įvestis",
    email: "el. pašto adresas",
    url: "URL",
    emoji: "jaustukas",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO data ir laikas",
    date: "ISO data",
    time: "ISO laikas",
    duration: "ISO trukmė",
    ipv4: "IPv4 adresas",
    ipv6: "IPv6 adresas",
    cidrv4: "IPv4 tinklo prefiksas (CIDR)",
    cidrv6: "IPv6 tinklo prefiksas (CIDR)",
    base64: "base64 užkoduota eilutė",
    base64url: "base64url užkoduota eilutė",
    json_string: "JSON eilutė",
    e164: "E.164 numeris",
    jwt: "JWT",
    template_literal: "įvestis"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "skaičius",
    bigint: "sveikasis skaičius",
    string: "eilutė",
    boolean: "loginė reikšmė",
    undefined: "neapibrėžta reikšmė",
    function: "funkcija",
    symbol: "simbolis",
    array: "masyvas",
    object: "objektas",
    null: "nulinė reikšmė"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Gautas tipas ${received}, o tikėtasi - instanceof ${issue2.expected}`;
        }
        return `Gautas tipas ${received}, o tikėtasi - ${expected}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Privalo būti ${stringifyPrimitive(issue2.values[0])}`;
        return `Privalo būti vienas iš ${joinValues(issue2.values, "|")} pasirinkimų`;
      case "too_big": {
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        const sizing = getSizing(issue2.origin, getUnitTypeFromNumber(Number(issue2.maximum)), issue2.inclusive ?? false, "smaller");
        if (sizing?.verb)
          return `${capitalizeFirstCharacter(origin ?? issue2.origin ?? "reikšmė")} ${sizing.verb} ${issue2.maximum.toString()} ${sizing.unit ?? "elementų"}`;
        const adj = issue2.inclusive ? "ne didesnis kaip" : "mažesnis kaip";
        return `${capitalizeFirstCharacter(origin ?? issue2.origin ?? "reikšmė")} turi būti ${adj} ${issue2.maximum.toString()} ${sizing?.unit}`;
      }
      case "too_small": {
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        const sizing = getSizing(issue2.origin, getUnitTypeFromNumber(Number(issue2.minimum)), issue2.inclusive ?? false, "bigger");
        if (sizing?.verb)
          return `${capitalizeFirstCharacter(origin ?? issue2.origin ?? "reikšmė")} ${sizing.verb} ${issue2.minimum.toString()} ${sizing.unit ?? "elementų"}`;
        const adj = issue2.inclusive ? "ne mažesnis kaip" : "didesnis kaip";
        return `${capitalizeFirstCharacter(origin ?? issue2.origin ?? "reikšmė")} turi būti ${adj} ${issue2.minimum.toString()} ${sizing?.unit}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Eilutė privalo prasidėti "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Eilutė privalo pasibaigti "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Eilutė privalo įtraukti "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Eilutė privalo atitikti ${_issue.pattern}`;
        return `Neteisingas ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Skaičius privalo būti ${issue2.divisor} kartotinis.`;
      case "unrecognized_keys":
        return `Neatpažint${issue2.keys.length > 1 ? "i" : "as"} rakt${issue2.keys.length > 1 ? "ai" : "as"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return "Rastas klaidingas raktas";
      case "invalid_union":
        return "Klaidinga įvestis";
      case "invalid_element": {
        const origin = TypeDictionary[issue2.origin] ?? issue2.origin;
        return `${capitalizeFirstCharacter(origin ?? issue2.origin ?? "reikšmė")} turi klaidingą įvestį`;
      }
      default:
        return "Klaidinga įvestis";
    }
  };
};
function lt_default() {
  return {
    localeError: error28()
  };
}

// node_modules/zod/v4/locales/mk.js
var error29 = () => {
  const Sizable = {
    string: { unit: "знаци", verb: "да имаат" },
    file: { unit: "бајти", verb: "да имаат" },
    array: { unit: "ставки", verb: "да имаат" },
    set: { unit: "ставки", verb: "да имаат" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "внес",
    email: "адреса на е-пошта",
    url: "URL",
    emoji: "емоџи",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO датум и време",
    date: "ISO датум",
    time: "ISO време",
    duration: "ISO времетраење",
    ipv4: "IPv4 адреса",
    ipv6: "IPv6 адреса",
    cidrv4: "IPv4 опсег",
    cidrv6: "IPv6 опсег",
    base64: "base64-енкодирана низа",
    base64url: "base64url-енкодирана низа",
    json_string: "JSON низа",
    e164: "E.164 број",
    jwt: "JWT",
    template_literal: "внес"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "број",
    array: "низа"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Грешен внес: се очекува instanceof ${issue2.expected}, примено ${received}`;
        }
        return `Грешен внес: се очекува ${expected}, примено ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Invalid input: expected ${stringifyPrimitive(issue2.values[0])}`;
        return `Грешана опција: се очекува една ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Премногу голем: се очекува ${issue2.origin ?? "вредноста"} да има ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "елементи"}`;
        return `Премногу голем: се очекува ${issue2.origin ?? "вредноста"} да биде ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Премногу мал: се очекува ${issue2.origin} да има ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Премногу мал: се очекува ${issue2.origin} да биде ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Неважечка низа: мора да започнува со "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Неважечка низа: мора да завршува со "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Неважечка низа: мора да вклучува "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Неважечка низа: мора да одгоара на патернот ${_issue.pattern}`;
        return `Invalid ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Грешен број: мора да биде делив со ${issue2.divisor}`;
      case "unrecognized_keys":
        return `${issue2.keys.length > 1 ? "Непрепознаени клучеви" : "Непрепознаен клуч"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Грешен клуч во ${issue2.origin}`;
      case "invalid_union":
        return "Грешен внес";
      case "invalid_element":
        return `Грешна вредност во ${issue2.origin}`;
      default:
        return `Грешен внес`;
    }
  };
};
function mk_default() {
  return {
    localeError: error29()
  };
}

// node_modules/zod/v4/locales/ms.js
var error30 = () => {
  const Sizable = {
    string: { unit: "aksara", verb: "mempunyai" },
    file: { unit: "bait", verb: "mempunyai" },
    array: { unit: "elemen", verb: "mempunyai" },
    set: { unit: "elemen", verb: "mempunyai" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "alamat e-mel",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "tarikh masa ISO",
    date: "tarikh ISO",
    time: "masa ISO",
    duration: "tempoh ISO",
    ipv4: "alamat IPv4",
    ipv6: "alamat IPv6",
    cidrv4: "julat IPv4",
    cidrv6: "julat IPv6",
    base64: "string dikodkan base64",
    base64url: "string dikodkan base64url",
    json_string: "string JSON",
    e164: "nombor E.164",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "nombor"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Input tidak sah: dijangka instanceof ${issue2.expected}, diterima ${received}`;
        }
        return `Input tidak sah: dijangka ${expected}, diterima ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Input tidak sah: dijangka ${stringifyPrimitive(issue2.values[0])}`;
        return `Pilihan tidak sah: dijangka salah satu daripada ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Terlalu besar: dijangka ${issue2.origin ?? "nilai"} ${sizing.verb} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elemen"}`;
        return `Terlalu besar: dijangka ${issue2.origin ?? "nilai"} adalah ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Terlalu kecil: dijangka ${issue2.origin} ${sizing.verb} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Terlalu kecil: dijangka ${issue2.origin} adalah ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `String tidak sah: mesti bermula dengan "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `String tidak sah: mesti berakhir dengan "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `String tidak sah: mesti mengandungi "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `String tidak sah: mesti sepadan dengan corak ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} tidak sah`;
      }
      case "not_multiple_of":
        return `Nombor tidak sah: perlu gandaan ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Kunci tidak dikenali: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Kunci tidak sah dalam ${issue2.origin}`;
      case "invalid_union":
        return "Input tidak sah";
      case "invalid_element":
        return `Nilai tidak sah dalam ${issue2.origin}`;
      default:
        return `Input tidak sah`;
    }
  };
};
function ms_default() {
  return {
    localeError: error30()
  };
}

// node_modules/zod/v4/locales/nl.js
var error31 = () => {
  const Sizable = {
    string: { unit: "tekens", verb: "heeft" },
    file: { unit: "bytes", verb: "heeft" },
    array: { unit: "elementen", verb: "heeft" },
    set: { unit: "elementen", verb: "heeft" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "invoer",
    email: "emailadres",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datum en tijd",
    date: "ISO datum",
    time: "ISO tijd",
    duration: "ISO duur",
    ipv4: "IPv4-adres",
    ipv6: "IPv6-adres",
    cidrv4: "IPv4-bereik",
    cidrv6: "IPv6-bereik",
    base64: "base64-gecodeerde tekst",
    base64url: "base64 URL-gecodeerde tekst",
    json_string: "JSON string",
    e164: "E.164-nummer",
    jwt: "JWT",
    template_literal: "invoer"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "getal"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Ongeldige invoer: verwacht instanceof ${issue2.expected}, ontving ${received}`;
        }
        return `Ongeldige invoer: verwacht ${expected}, ontving ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Ongeldige invoer: verwacht ${stringifyPrimitive(issue2.values[0])}`;
        return `Ongeldige optie: verwacht één van ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        const longName = issue2.origin === "date" ? "laat" : issue2.origin === "string" ? "lang" : "groot";
        if (sizing)
          return `Te ${longName}: verwacht dat ${issue2.origin ?? "waarde"} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementen"} ${sizing.verb}`;
        return `Te ${longName}: verwacht dat ${issue2.origin ?? "waarde"} ${adj}${issue2.maximum.toString()} is`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        const shortName = issue2.origin === "date" ? "vroeg" : issue2.origin === "string" ? "kort" : "klein";
        if (sizing) {
          return `Te ${shortName}: verwacht dat ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit} ${sizing.verb}`;
        }
        return `Te ${shortName}: verwacht dat ${issue2.origin} ${adj}${issue2.minimum.toString()} is`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Ongeldige tekst: moet met "${_issue.prefix}" beginnen`;
        }
        if (_issue.format === "ends_with")
          return `Ongeldige tekst: moet op "${_issue.suffix}" eindigen`;
        if (_issue.format === "includes")
          return `Ongeldige tekst: moet "${_issue.includes}" bevatten`;
        if (_issue.format === "regex")
          return `Ongeldige tekst: moet overeenkomen met patroon ${_issue.pattern}`;
        return `Ongeldig: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Ongeldig getal: moet een veelvoud van ${issue2.divisor} zijn`;
      case "unrecognized_keys":
        return `Onbekende key${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Ongeldige key in ${issue2.origin}`;
      case "invalid_union":
        return "Ongeldige invoer";
      case "invalid_element":
        return `Ongeldige waarde in ${issue2.origin}`;
      default:
        return `Ongeldige invoer`;
    }
  };
};
function nl_default() {
  return {
    localeError: error31()
  };
}

// node_modules/zod/v4/locales/no.js
var error32 = () => {
  const Sizable = {
    string: { unit: "tegn", verb: "å ha" },
    file: { unit: "bytes", verb: "å ha" },
    array: { unit: "elementer", verb: "å inneholde" },
    set: { unit: "elementer", verb: "å inneholde" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "input",
    email: "e-postadresse",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO dato- og klokkeslett",
    date: "ISO-dato",
    time: "ISO-klokkeslett",
    duration: "ISO-varighet",
    ipv4: "IPv4-område",
    ipv6: "IPv6-område",
    cidrv4: "IPv4-spekter",
    cidrv6: "IPv6-spekter",
    base64: "base64-enkodet streng",
    base64url: "base64url-enkodet streng",
    json_string: "JSON-streng",
    e164: "E.164-nummer",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "tall",
    array: "liste"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Ugyldig input: forventet instanceof ${issue2.expected}, fikk ${received}`;
        }
        return `Ugyldig input: forventet ${expected}, fikk ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Ugyldig verdi: forventet ${stringifyPrimitive(issue2.values[0])}`;
        return `Ugyldig valg: forventet en av ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `For stor(t): forventet ${issue2.origin ?? "value"} til å ha ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementer"}`;
        return `For stor(t): forventet ${issue2.origin ?? "value"} til å ha ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `For lite(n): forventet ${issue2.origin} til å ha ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `For lite(n): forventet ${issue2.origin} til å ha ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Ugyldig streng: må starte med "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Ugyldig streng: må ende med "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Ugyldig streng: må inneholde "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Ugyldig streng: må matche mønsteret ${_issue.pattern}`;
        return `Ugyldig ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Ugyldig tall: må være et multiplum av ${issue2.divisor}`;
      case "unrecognized_keys":
        return `${issue2.keys.length > 1 ? "Ukjente nøkler" : "Ukjent nøkkel"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Ugyldig nøkkel i ${issue2.origin}`;
      case "invalid_union":
        return "Ugyldig input";
      case "invalid_element":
        return `Ugyldig verdi i ${issue2.origin}`;
      default:
        return `Ugyldig input`;
    }
  };
};
function no_default() {
  return {
    localeError: error32()
  };
}

// node_modules/zod/v4/locales/ota.js
var error33 = () => {
  const Sizable = {
    string: { unit: "harf", verb: "olmalıdır" },
    file: { unit: "bayt", verb: "olmalıdır" },
    array: { unit: "unsur", verb: "olmalıdır" },
    set: { unit: "unsur", verb: "olmalıdır" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "giren",
    email: "epostagâh",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO hengâmı",
    date: "ISO tarihi",
    time: "ISO zamanı",
    duration: "ISO müddeti",
    ipv4: "IPv4 nişânı",
    ipv6: "IPv6 nişânı",
    cidrv4: "IPv4 menzili",
    cidrv6: "IPv6 menzili",
    base64: "base64-şifreli metin",
    base64url: "base64url-şifreli metin",
    json_string: "JSON metin",
    e164: "E.164 sayısı",
    jwt: "JWT",
    template_literal: "giren"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "numara",
    array: "saf",
    null: "gayb"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Fâsit giren: umulan instanceof ${issue2.expected}, alınan ${received}`;
        }
        return `Fâsit giren: umulan ${expected}, alınan ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Fâsit giren: umulan ${stringifyPrimitive(issue2.values[0])}`;
        return `Fâsit tercih: mûteberler ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Fazla büyük: ${issue2.origin ?? "value"}, ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elements"} sahip olmalıydı.`;
        return `Fazla büyük: ${issue2.origin ?? "value"}, ${adj}${issue2.maximum.toString()} olmalıydı.`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Fazla küçük: ${issue2.origin}, ${adj}${issue2.minimum.toString()} ${sizing.unit} sahip olmalıydı.`;
        }
        return `Fazla küçük: ${issue2.origin}, ${adj}${issue2.minimum.toString()} olmalıydı.`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Fâsit metin: "${_issue.prefix}" ile başlamalı.`;
        if (_issue.format === "ends_with")
          return `Fâsit metin: "${_issue.suffix}" ile bitmeli.`;
        if (_issue.format === "includes")
          return `Fâsit metin: "${_issue.includes}" ihtivâ etmeli.`;
        if (_issue.format === "regex")
          return `Fâsit metin: ${_issue.pattern} nakşına uymalı.`;
        return `Fâsit ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Fâsit sayı: ${issue2.divisor} katı olmalıydı.`;
      case "unrecognized_keys":
        return `Tanınmayan anahtar ${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `${issue2.origin} için tanınmayan anahtar var.`;
      case "invalid_union":
        return "Giren tanınamadı.";
      case "invalid_element":
        return `${issue2.origin} için tanınmayan kıymet var.`;
      default:
        return `Kıymet tanınamadı.`;
    }
  };
};
function ota_default() {
  return {
    localeError: error33()
  };
}

// node_modules/zod/v4/locales/ps.js
var error34 = () => {
  const Sizable = {
    string: { unit: "توکي", verb: "ولري" },
    file: { unit: "بایټس", verb: "ولري" },
    array: { unit: "توکي", verb: "ولري" },
    set: { unit: "توکي", verb: "ولري" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ورودي",
    email: "بریښنالیک",
    url: "یو آر ال",
    emoji: "ایموجي",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "نیټه او وخت",
    date: "نېټه",
    time: "وخت",
    duration: "موده",
    ipv4: "د IPv4 پته",
    ipv6: "د IPv6 پته",
    cidrv4: "د IPv4 ساحه",
    cidrv6: "د IPv6 ساحه",
    base64: "base64-encoded متن",
    base64url: "base64url-encoded متن",
    json_string: "JSON متن",
    e164: "د E.164 شمېره",
    jwt: "JWT",
    template_literal: "ورودي"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "عدد",
    array: "ارې"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `ناسم ورودي: باید instanceof ${issue2.expected} وای, مګر ${received} ترلاسه شو`;
        }
        return `ناسم ورودي: باید ${expected} وای, مګر ${received} ترلاسه شو`;
      }
      case "invalid_value":
        if (issue2.values.length === 1) {
          return `ناسم ورودي: باید ${stringifyPrimitive(issue2.values[0])} وای`;
        }
        return `ناسم انتخاب: باید یو له ${joinValues(issue2.values, "|")} څخه وای`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `ډیر لوی: ${issue2.origin ?? "ارزښت"} باید ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "عنصرونه"} ولري`;
        }
        return `ډیر لوی: ${issue2.origin ?? "ارزښت"} باید ${adj}${issue2.maximum.toString()} وي`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `ډیر کوچنی: ${issue2.origin} باید ${adj}${issue2.minimum.toString()} ${sizing.unit} ولري`;
        }
        return `ډیر کوچنی: ${issue2.origin} باید ${adj}${issue2.minimum.toString()} وي`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `ناسم متن: باید د "${_issue.prefix}" سره پیل شي`;
        }
        if (_issue.format === "ends_with") {
          return `ناسم متن: باید د "${_issue.suffix}" سره پای ته ورسيږي`;
        }
        if (_issue.format === "includes") {
          return `ناسم متن: باید "${_issue.includes}" ولري`;
        }
        if (_issue.format === "regex") {
          return `ناسم متن: باید د ${_issue.pattern} سره مطابقت ولري`;
        }
        return `${FormatDictionary[_issue.format] ?? issue2.format} ناسم دی`;
      }
      case "not_multiple_of":
        return `ناسم عدد: باید د ${issue2.divisor} مضرب وي`;
      case "unrecognized_keys":
        return `ناسم ${issue2.keys.length > 1 ? "کلیډونه" : "کلیډ"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `ناسم کلیډ په ${issue2.origin} کې`;
      case "invalid_union":
        return `ناسمه ورودي`;
      case "invalid_element":
        return `ناسم عنصر په ${issue2.origin} کې`;
      default:
        return `ناسمه ورودي`;
    }
  };
};
function ps_default() {
  return {
    localeError: error34()
  };
}

// node_modules/zod/v4/locales/pl.js
var error35 = () => {
  const Sizable = {
    string: { unit: "znaków", verb: "mieć" },
    file: { unit: "bajtów", verb: "mieć" },
    array: { unit: "elementów", verb: "mieć" },
    set: { unit: "elementów", verb: "mieć" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "wyrażenie",
    email: "adres email",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "data i godzina w formacie ISO",
    date: "data w formacie ISO",
    time: "godzina w formacie ISO",
    duration: "czas trwania ISO",
    ipv4: "adres IPv4",
    ipv6: "adres IPv6",
    cidrv4: "zakres IPv4",
    cidrv6: "zakres IPv6",
    base64: "ciąg znaków zakodowany w formacie base64",
    base64url: "ciąg znaków zakodowany w formacie base64url",
    json_string: "ciąg znaków w formacie JSON",
    e164: "liczba E.164",
    jwt: "JWT",
    template_literal: "wejście"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "liczba",
    array: "tablica"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Nieprawidłowe dane wejściowe: oczekiwano instanceof ${issue2.expected}, otrzymano ${received}`;
        }
        return `Nieprawidłowe dane wejściowe: oczekiwano ${expected}, otrzymano ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Nieprawidłowe dane wejściowe: oczekiwano ${stringifyPrimitive(issue2.values[0])}`;
        return `Nieprawidłowa opcja: oczekiwano jednej z wartości ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Za duża wartość: oczekiwano, że ${issue2.origin ?? "wartość"} będzie mieć ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementów"}`;
        }
        return `Zbyt duż(y/a/e): oczekiwano, że ${issue2.origin ?? "wartość"} będzie wynosić ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Za mała wartość: oczekiwano, że ${issue2.origin ?? "wartość"} będzie mieć ${adj}${issue2.minimum.toString()} ${sizing.unit ?? "elementów"}`;
        }
        return `Zbyt mał(y/a/e): oczekiwano, że ${issue2.origin ?? "wartość"} będzie wynosić ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Nieprawidłowy ciąg znaków: musi zaczynać się od "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Nieprawidłowy ciąg znaków: musi kończyć się na "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Nieprawidłowy ciąg znaków: musi zawierać "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Nieprawidłowy ciąg znaków: musi odpowiadać wzorcowi ${_issue.pattern}`;
        return `Nieprawidłow(y/a/e) ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Nieprawidłowa liczba: musi być wielokrotnością ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Nierozpoznane klucze${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Nieprawidłowy klucz w ${issue2.origin}`;
      case "invalid_union":
        return "Nieprawidłowe dane wejściowe";
      case "invalid_element":
        return `Nieprawidłowa wartość w ${issue2.origin}`;
      default:
        return `Nieprawidłowe dane wejściowe`;
    }
  };
};
function pl_default() {
  return {
    localeError: error35()
  };
}

// node_modules/zod/v4/locales/pt.js
var error36 = () => {
  const Sizable = {
    string: { unit: "caracteres", verb: "ter" },
    file: { unit: "bytes", verb: "ter" },
    array: { unit: "itens", verb: "ter" },
    set: { unit: "itens", verb: "ter" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "padrão",
    email: "endereço de e-mail",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "data e hora ISO",
    date: "data ISO",
    time: "hora ISO",
    duration: "duração ISO",
    ipv4: "endereço IPv4",
    ipv6: "endereço IPv6",
    cidrv4: "faixa de IPv4",
    cidrv6: "faixa de IPv6",
    base64: "texto codificado em base64",
    base64url: "URL codificada em base64",
    json_string: "texto JSON",
    e164: "número E.164",
    jwt: "JWT",
    template_literal: "entrada"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "número",
    null: "nulo"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Tipo inválido: esperado instanceof ${issue2.expected}, recebido ${received}`;
        }
        return `Tipo inválido: esperado ${expected}, recebido ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Entrada inválida: esperado ${stringifyPrimitive(issue2.values[0])}`;
        return `Opção inválida: esperada uma das ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Muito grande: esperado que ${issue2.origin ?? "valor"} tivesse ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementos"}`;
        return `Muito grande: esperado que ${issue2.origin ?? "valor"} fosse ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Muito pequeno: esperado que ${issue2.origin} tivesse ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Muito pequeno: esperado que ${issue2.origin} fosse ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Texto inválido: deve começar com "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Texto inválido: deve terminar com "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Texto inválido: deve incluir "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Texto inválido: deve corresponder ao padrão ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} inválido`;
      }
      case "not_multiple_of":
        return `Número inválido: deve ser múltiplo de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Chave${issue2.keys.length > 1 ? "s" : ""} desconhecida${issue2.keys.length > 1 ? "s" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Chave inválida em ${issue2.origin}`;
      case "invalid_union":
        return "Entrada inválida";
      case "invalid_element":
        return `Valor inválido em ${issue2.origin}`;
      default:
        return `Campo inválido`;
    }
  };
};
function pt_default() {
  return {
    localeError: error36()
  };
}

// node_modules/zod/v4/locales/ro.js
var error37 = () => {
  const Sizable = {
    string: { unit: "caractere", verb: "să aibă" },
    file: { unit: "octeți", verb: "să aibă" },
    array: { unit: "elemente", verb: "să aibă" },
    set: { unit: "elemente", verb: "să aibă" },
    map: { unit: "intrări", verb: "să aibă" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "intrare",
    email: "adresă de email",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "dată și oră ISO",
    date: "dată ISO",
    time: "oră ISO",
    duration: "durată ISO",
    ipv4: "adresă IPv4",
    ipv6: "adresă IPv6",
    mac: "adresă MAC",
    cidrv4: "interval IPv4",
    cidrv6: "interval IPv6",
    base64: "șir codat base64",
    base64url: "șir codat base64url",
    json_string: "șir JSON",
    e164: "număr E.164",
    jwt: "JWT",
    template_literal: "intrare"
  };
  const TypeDictionary = {
    nan: "NaN",
    string: "șir",
    number: "număr",
    boolean: "boolean",
    function: "funcție",
    array: "matrice",
    object: "obiect",
    undefined: "nedefinit",
    symbol: "simbol",
    bigint: "număr mare",
    void: "void",
    never: "never",
    map: "hartă",
    set: "set"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        return `Intrare invalidă: așteptat ${expected}, primit ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Intrare invalidă: așteptat ${stringifyPrimitive(issue2.values[0])}`;
        return `Opțiune invalidă: așteptat una dintre ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Prea mare: așteptat ca ${issue2.origin ?? "valoarea"} ${sizing.verb} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elemente"}`;
        return `Prea mare: așteptat ca ${issue2.origin ?? "valoarea"} să fie ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Prea mic: așteptat ca ${issue2.origin} ${sizing.verb} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Prea mic: așteptat ca ${issue2.origin} să fie ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Șir invalid: trebuie să înceapă cu "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Șir invalid: trebuie să se termine cu "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Șir invalid: trebuie să includă "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Șir invalid: trebuie să se potrivească cu modelul ${_issue.pattern}`;
        return `Format invalid: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Număr invalid: trebuie să fie multiplu de ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Chei nerecunoscute: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Cheie invalidă în ${issue2.origin}`;
      case "invalid_union":
        return "Intrare invalidă";
      case "invalid_element":
        return `Valoare invalidă în ${issue2.origin}`;
      default:
        return `Intrare invalidă`;
    }
  };
};
function ro_default() {
  return {
    localeError: error37()
  };
}

// node_modules/zod/v4/locales/ru.js
function getRussianPlural(count, one, few, many) {
  const absCount = Math.abs(count);
  const lastDigit = absCount % 10;
  const lastTwoDigits = absCount % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 19) {
    return many;
  }
  if (lastDigit === 1) {
    return one;
  }
  if (lastDigit >= 2 && lastDigit <= 4) {
    return few;
  }
  return many;
}
var error38 = () => {
  const Sizable = {
    string: {
      unit: {
        one: "символ",
        few: "символа",
        many: "символов"
      },
      verb: "иметь"
    },
    file: {
      unit: {
        one: "байт",
        few: "байта",
        many: "байт"
      },
      verb: "иметь"
    },
    array: {
      unit: {
        one: "элемент",
        few: "элемента",
        many: "элементов"
      },
      verb: "иметь"
    },
    set: {
      unit: {
        one: "элемент",
        few: "элемента",
        many: "элементов"
      },
      verb: "иметь"
    }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ввод",
    email: "email адрес",
    url: "URL",
    emoji: "эмодзи",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO дата и время",
    date: "ISO дата",
    time: "ISO время",
    duration: "ISO длительность",
    ipv4: "IPv4 адрес",
    ipv6: "IPv6 адрес",
    cidrv4: "IPv4 диапазон",
    cidrv6: "IPv6 диапазон",
    base64: "строка в формате base64",
    base64url: "строка в формате base64url",
    json_string: "JSON строка",
    e164: "номер E.164",
    jwt: "JWT",
    template_literal: "ввод"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "число",
    array: "массив"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Неверный ввод: ожидалось instanceof ${issue2.expected}, получено ${received}`;
        }
        return `Неверный ввод: ожидалось ${expected}, получено ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Неверный ввод: ожидалось ${stringifyPrimitive(issue2.values[0])}`;
        return `Неверный вариант: ожидалось одно из ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          const maxValue = Number(issue2.maximum);
          const unit = getRussianPlural(maxValue, sizing.unit.one, sizing.unit.few, sizing.unit.many);
          return `Слишком большое значение: ожидалось, что ${issue2.origin ?? "значение"} будет иметь ${adj}${issue2.maximum.toString()} ${unit}`;
        }
        return `Слишком большое значение: ожидалось, что ${issue2.origin ?? "значение"} будет ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          const minValue = Number(issue2.minimum);
          const unit = getRussianPlural(minValue, sizing.unit.one, sizing.unit.few, sizing.unit.many);
          return `Слишком маленькое значение: ожидалось, что ${issue2.origin} будет иметь ${adj}${issue2.minimum.toString()} ${unit}`;
        }
        return `Слишком маленькое значение: ожидалось, что ${issue2.origin} будет ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Неверная строка: должна начинаться с "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Неверная строка: должна заканчиваться на "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Неверная строка: должна содержать "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Неверная строка: должна соответствовать шаблону ${_issue.pattern}`;
        return `Неверный ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Неверное число: должно быть кратным ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Нераспознанн${issue2.keys.length > 1 ? "ые" : "ый"} ключ${issue2.keys.length > 1 ? "и" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Неверный ключ в ${issue2.origin}`;
      case "invalid_union":
        return "Неверные входные данные";
      case "invalid_element":
        return `Неверное значение в ${issue2.origin}`;
      default:
        return `Неверные входные данные`;
    }
  };
};
function ru_default() {
  return {
    localeError: error38()
  };
}

// node_modules/zod/v4/locales/sl.js
var error39 = () => {
  const Sizable = {
    string: { unit: "znakov", verb: "imeti" },
    file: { unit: "bajtov", verb: "imeti" },
    array: { unit: "elementov", verb: "imeti" },
    set: { unit: "elementov", verb: "imeti" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "vnos",
    email: "e-poštni naslov",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO datum in čas",
    date: "ISO datum",
    time: "ISO čas",
    duration: "ISO trajanje",
    ipv4: "IPv4 naslov",
    ipv6: "IPv6 naslov",
    cidrv4: "obseg IPv4",
    cidrv6: "obseg IPv6",
    base64: "base64 kodiran niz",
    base64url: "base64url kodiran niz",
    json_string: "JSON niz",
    e164: "E.164 številka",
    jwt: "JWT",
    template_literal: "vnos"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "število",
    array: "tabela"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Neveljaven vnos: pričakovano instanceof ${issue2.expected}, prejeto ${received}`;
        }
        return `Neveljaven vnos: pričakovano ${expected}, prejeto ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Neveljaven vnos: pričakovano ${stringifyPrimitive(issue2.values[0])}`;
        return `Neveljavna možnost: pričakovano eno izmed ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Preveliko: pričakovano, da bo ${issue2.origin ?? "vrednost"} imelo ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "elementov"}`;
        return `Preveliko: pričakovano, da bo ${issue2.origin ?? "vrednost"} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Premajhno: pričakovano, da bo ${issue2.origin} imelo ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Premajhno: pričakovano, da bo ${issue2.origin} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Neveljaven niz: mora se začeti z "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Neveljaven niz: mora se končati z "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Neveljaven niz: mora vsebovati "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Neveljaven niz: mora ustrezati vzorcu ${_issue.pattern}`;
        return `Neveljaven ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Neveljavno število: mora biti večkratnik ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Neprepoznan${issue2.keys.length > 1 ? "i ključi" : " ključ"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Neveljaven ključ v ${issue2.origin}`;
      case "invalid_union":
        return "Neveljaven vnos";
      case "invalid_element":
        return `Neveljavna vrednost v ${issue2.origin}`;
      default:
        return "Neveljaven vnos";
    }
  };
};
function sl_default() {
  return {
    localeError: error39()
  };
}

// node_modules/zod/v4/locales/sv.js
var error40 = () => {
  const Sizable = {
    string: { unit: "tecken", verb: "att ha" },
    file: { unit: "bytes", verb: "att ha" },
    array: { unit: "objekt", verb: "att innehålla" },
    set: { unit: "objekt", verb: "att innehålla" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "reguljärt uttryck",
    email: "e-postadress",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO-datum och tid",
    date: "ISO-datum",
    time: "ISO-tid",
    duration: "ISO-varaktighet",
    ipv4: "IPv4-intervall",
    ipv6: "IPv6-intervall",
    cidrv4: "IPv4-spektrum",
    cidrv6: "IPv6-spektrum",
    base64: "base64-kodad sträng",
    base64url: "base64url-kodad sträng",
    json_string: "JSON-sträng",
    e164: "E.164-nummer",
    jwt: "JWT",
    template_literal: "mall-literal"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "antal",
    array: "lista"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Ogiltig inmatning: förväntat instanceof ${issue2.expected}, fick ${received}`;
        }
        return `Ogiltig inmatning: förväntat ${expected}, fick ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Ogiltig inmatning: förväntat ${stringifyPrimitive(issue2.values[0])}`;
        return `Ogiltigt val: förväntade en av ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `För stor(t): förväntade ${issue2.origin ?? "värdet"} att ha ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "element"}`;
        }
        return `För stor(t): förväntat ${issue2.origin ?? "värdet"} att ha ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `För lite(t): förväntade ${issue2.origin ?? "värdet"} att ha ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `För lite(t): förväntade ${issue2.origin ?? "värdet"} att ha ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `Ogiltig sträng: måste börja med "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `Ogiltig sträng: måste sluta med "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Ogiltig sträng: måste innehålla "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Ogiltig sträng: måste matcha mönstret "${_issue.pattern}"`;
        return `Ogiltig(t) ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Ogiltigt tal: måste vara en multipel av ${issue2.divisor}`;
      case "unrecognized_keys":
        return `${issue2.keys.length > 1 ? "Okända nycklar" : "Okänd nyckel"}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Ogiltig nyckel i ${issue2.origin ?? "värdet"}`;
      case "invalid_union":
        return "Ogiltig input";
      case "invalid_element":
        return `Ogiltigt värde i ${issue2.origin ?? "värdet"}`;
      default:
        return `Ogiltig input`;
    }
  };
};
function sv_default() {
  return {
    localeError: error40()
  };
}

// node_modules/zod/v4/locales/ta.js
var error41 = () => {
  const Sizable = {
    string: { unit: "எழுத்துக்கள்", verb: "கொண்டிருக்க வேண்டும்" },
    file: { unit: "பைட்டுகள்", verb: "கொண்டிருக்க வேண்டும்" },
    array: { unit: "உறுப்புகள்", verb: "கொண்டிருக்க வேண்டும்" },
    set: { unit: "உறுப்புகள்", verb: "கொண்டிருக்க வேண்டும்" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "உள்ளீடு",
    email: "மின்னஞ்சல் முகவரி",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO தேதி நேரம்",
    date: "ISO தேதி",
    time: "ISO நேரம்",
    duration: "ISO கால அளவு",
    ipv4: "IPv4 முகவரி",
    ipv6: "IPv6 முகவரி",
    cidrv4: "IPv4 வரம்பு",
    cidrv6: "IPv6 வரம்பு",
    base64: "base64-encoded சரம்",
    base64url: "base64url-encoded சரம்",
    json_string: "JSON சரம்",
    e164: "E.164 எண்",
    jwt: "JWT",
    template_literal: "input"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "எண்",
    array: "அணி",
    null: "வெறுமை"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `தவறான உள்ளீடு: எதிர்பார்க்கப்பட்டது instanceof ${issue2.expected}, பெறப்பட்டது ${received}`;
        }
        return `தவறான உள்ளீடு: எதிர்பார்க்கப்பட்டது ${expected}, பெறப்பட்டது ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `தவறான உள்ளீடு: எதிர்பார்க்கப்பட்டது ${stringifyPrimitive(issue2.values[0])}`;
        return `தவறான விருப்பம்: எதிர்பார்க்கப்பட்டது ${joinValues(issue2.values, "|")} இல் ஒன்று`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `மிக பெரியது: எதிர்பார்க்கப்பட்டது ${issue2.origin ?? "மதிப்பு"} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "உறுப்புகள்"} ஆக இருக்க வேண்டும்`;
        }
        return `மிக பெரியது: எதிர்பார்க்கப்பட்டது ${issue2.origin ?? "மதிப்பு"} ${adj}${issue2.maximum.toString()} ஆக இருக்க வேண்டும்`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `மிகச் சிறியது: எதிர்பார்க்கப்பட்டது ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit} ஆக இருக்க வேண்டும்`;
        }
        return `மிகச் சிறியது: எதிர்பார்க்கப்பட்டது ${issue2.origin} ${adj}${issue2.minimum.toString()} ஆக இருக்க வேண்டும்`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `தவறான சரம்: "${_issue.prefix}" இல் தொடங்க வேண்டும்`;
        if (_issue.format === "ends_with")
          return `தவறான சரம்: "${_issue.suffix}" இல் முடிவடைய வேண்டும்`;
        if (_issue.format === "includes")
          return `தவறான சரம்: "${_issue.includes}" ஐ உள்ளடக்க வேண்டும்`;
        if (_issue.format === "regex")
          return `தவறான சரம்: ${_issue.pattern} முறைபாட்டுடன் பொருந்த வேண்டும்`;
        return `தவறான ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `தவறான எண்: ${issue2.divisor} இன் பலமாக இருக்க வேண்டும்`;
      case "unrecognized_keys":
        return `அடையாளம் தெரியாத விசை${issue2.keys.length > 1 ? "கள்" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `${issue2.origin} இல் தவறான விசை`;
      case "invalid_union":
        return "தவறான உள்ளீடு";
      case "invalid_element":
        return `${issue2.origin} இல் தவறான மதிப்பு`;
      default:
        return `தவறான உள்ளீடு`;
    }
  };
};
function ta_default() {
  return {
    localeError: error41()
  };
}

// node_modules/zod/v4/locales/th.js
var error42 = () => {
  const Sizable = {
    string: { unit: "ตัวอักษร", verb: "ควรมี" },
    file: { unit: "ไบต์", verb: "ควรมี" },
    array: { unit: "รายการ", verb: "ควรมี" },
    set: { unit: "รายการ", verb: "ควรมี" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ข้อมูลที่ป้อน",
    email: "ที่อยู่อีเมล",
    url: "URL",
    emoji: "อิโมจิ",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "วันที่เวลาแบบ ISO",
    date: "วันที่แบบ ISO",
    time: "เวลาแบบ ISO",
    duration: "ช่วงเวลาแบบ ISO",
    ipv4: "ที่อยู่ IPv4",
    ipv6: "ที่อยู่ IPv6",
    cidrv4: "ช่วง IP แบบ IPv4",
    cidrv6: "ช่วง IP แบบ IPv6",
    base64: "ข้อความแบบ Base64",
    base64url: "ข้อความแบบ Base64 สำหรับ URL",
    json_string: "ข้อความแบบ JSON",
    e164: "เบอร์โทรศัพท์ระหว่างประเทศ (E.164)",
    jwt: "โทเคน JWT",
    template_literal: "ข้อมูลที่ป้อน"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "ตัวเลข",
    array: "อาร์เรย์ (Array)",
    null: "ไม่มีค่า (null)"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `ประเภทข้อมูลไม่ถูกต้อง: ควรเป็น instanceof ${issue2.expected} แต่ได้รับ ${received}`;
        }
        return `ประเภทข้อมูลไม่ถูกต้อง: ควรเป็น ${expected} แต่ได้รับ ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `ค่าไม่ถูกต้อง: ควรเป็น ${stringifyPrimitive(issue2.values[0])}`;
        return `ตัวเลือกไม่ถูกต้อง: ควรเป็นหนึ่งใน ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "ไม่เกิน" : "น้อยกว่า";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `เกินกำหนด: ${issue2.origin ?? "ค่า"} ควรมี${adj} ${issue2.maximum.toString()} ${sizing.unit ?? "รายการ"}`;
        return `เกินกำหนด: ${issue2.origin ?? "ค่า"} ควรมี${adj} ${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? "อย่างน้อย" : "มากกว่า";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `น้อยกว่ากำหนด: ${issue2.origin} ควรมี${adj} ${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `น้อยกว่ากำหนด: ${issue2.origin} ควรมี${adj} ${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `รูปแบบไม่ถูกต้อง: ข้อความต้องขึ้นต้นด้วย "${_issue.prefix}"`;
        }
        if (_issue.format === "ends_with")
          return `รูปแบบไม่ถูกต้อง: ข้อความต้องลงท้ายด้วย "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `รูปแบบไม่ถูกต้อง: ข้อความต้องมี "${_issue.includes}" อยู่ในข้อความ`;
        if (_issue.format === "regex")
          return `รูปแบบไม่ถูกต้อง: ต้องตรงกับรูปแบบที่กำหนด ${_issue.pattern}`;
        return `รูปแบบไม่ถูกต้อง: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `ตัวเลขไม่ถูกต้อง: ต้องเป็นจำนวนที่หารด้วย ${issue2.divisor} ได้ลงตัว`;
      case "unrecognized_keys":
        return `พบคีย์ที่ไม่รู้จัก: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `คีย์ไม่ถูกต้องใน ${issue2.origin}`;
      case "invalid_union":
        return "ข้อมูลไม่ถูกต้อง: ไม่ตรงกับรูปแบบยูเนียนที่กำหนดไว้";
      case "invalid_element":
        return `ข้อมูลไม่ถูกต้องใน ${issue2.origin}`;
      default:
        return `ข้อมูลไม่ถูกต้อง`;
    }
  };
};
function th_default() {
  return {
    localeError: error42()
  };
}

// node_modules/zod/v4/locales/tr.js
var error43 = () => {
  const Sizable = {
    string: { unit: "karakter", verb: "olmalı" },
    file: { unit: "bayt", verb: "olmalı" },
    array: { unit: "öğe", verb: "olmalı" },
    set: { unit: "öğe", verb: "olmalı" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "girdi",
    email: "e-posta adresi",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO tarih ve saat",
    date: "ISO tarih",
    time: "ISO saat",
    duration: "ISO süre",
    ipv4: "IPv4 adresi",
    ipv6: "IPv6 adresi",
    cidrv4: "IPv4 aralığı",
    cidrv6: "IPv6 aralığı",
    base64: "base64 ile şifrelenmiş metin",
    base64url: "base64url ile şifrelenmiş metin",
    json_string: "JSON dizesi",
    e164: "E.164 sayısı",
    jwt: "JWT",
    template_literal: "Şablon dizesi"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Geçersiz değer: beklenen instanceof ${issue2.expected}, alınan ${received}`;
        }
        return `Geçersiz değer: beklenen ${expected}, alınan ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Geçersiz değer: beklenen ${stringifyPrimitive(issue2.values[0])}`;
        return `Geçersiz seçenek: aşağıdakilerden biri olmalı: ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Çok büyük: beklenen ${issue2.origin ?? "değer"} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "öğe"}`;
        return `Çok büyük: beklenen ${issue2.origin ?? "değer"} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Çok küçük: beklenen ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        return `Çok küçük: beklenen ${issue2.origin} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Geçersiz metin: "${_issue.prefix}" ile başlamalı`;
        if (_issue.format === "ends_with")
          return `Geçersiz metin: "${_issue.suffix}" ile bitmeli`;
        if (_issue.format === "includes")
          return `Geçersiz metin: "${_issue.includes}" içermeli`;
        if (_issue.format === "regex")
          return `Geçersiz metin: ${_issue.pattern} desenine uymalı`;
        return `Geçersiz ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Geçersiz sayı: ${issue2.divisor} ile tam bölünebilmeli`;
      case "unrecognized_keys":
        return `Tanınmayan anahtar${issue2.keys.length > 1 ? "lar" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `${issue2.origin} içinde geçersiz anahtar`;
      case "invalid_union":
        return "Geçersiz değer";
      case "invalid_element":
        return `${issue2.origin} içinde geçersiz değer`;
      default:
        return `Geçersiz değer`;
    }
  };
};
function tr_default() {
  return {
    localeError: error43()
  };
}

// node_modules/zod/v4/locales/uk.js
var error44 = () => {
  const Sizable = {
    string: { unit: "символів", verb: "матиме" },
    file: { unit: "байтів", verb: "матиме" },
    array: { unit: "елементів", verb: "матиме" },
    set: { unit: "елементів", verb: "матиме" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "вхідні дані",
    email: "адреса електронної пошти",
    url: "URL",
    emoji: "емодзі",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "дата та час ISO",
    date: "дата ISO",
    time: "час ISO",
    duration: "тривалість ISO",
    ipv4: "адреса IPv4",
    ipv6: "адреса IPv6",
    cidrv4: "діапазон IPv4",
    cidrv6: "діапазон IPv6",
    base64: "рядок у кодуванні base64",
    base64url: "рядок у кодуванні base64url",
    json_string: "рядок JSON",
    e164: "номер E.164",
    jwt: "JWT",
    template_literal: "вхідні дані"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "число",
    array: "масив"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Неправильні вхідні дані: очікується instanceof ${issue2.expected}, отримано ${received}`;
        }
        return `Неправильні вхідні дані: очікується ${expected}, отримано ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Неправильні вхідні дані: очікується ${stringifyPrimitive(issue2.values[0])}`;
        return `Неправильна опція: очікується одне з ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Занадто велике: очікується, що ${issue2.origin ?? "значення"} ${sizing.verb} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "елементів"}`;
        return `Занадто велике: очікується, що ${issue2.origin ?? "значення"} буде ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Занадто мале: очікується, що ${issue2.origin} ${sizing.verb} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Занадто мале: очікується, що ${issue2.origin} буде ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Неправильний рядок: повинен починатися з "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Неправильний рядок: повинен закінчуватися на "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Неправильний рядок: повинен містити "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Неправильний рядок: повинен відповідати шаблону ${_issue.pattern}`;
        return `Неправильний ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Неправильне число: повинно бути кратним ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Нерозпізнаний ключ${issue2.keys.length > 1 ? "і" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Неправильний ключ у ${issue2.origin}`;
      case "invalid_union":
        return "Неправильні вхідні дані";
      case "invalid_element":
        return `Неправильне значення у ${issue2.origin}`;
      default:
        return `Неправильні вхідні дані`;
    }
  };
};
function uk_default() {
  return {
    localeError: error44()
  };
}

// node_modules/zod/v4/locales/ua.js
function ua_default() {
  return uk_default();
}

// node_modules/zod/v4/locales/ur.js
var error45 = () => {
  const Sizable = {
    string: { unit: "حروف", verb: "ہونا" },
    file: { unit: "بائٹس", verb: "ہونا" },
    array: { unit: "آئٹمز", verb: "ہونا" },
    set: { unit: "آئٹمز", verb: "ہونا" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ان پٹ",
    email: "ای میل ایڈریس",
    url: "یو آر ایل",
    emoji: "ایموجی",
    uuid: "یو یو آئی ڈی",
    uuidv4: "یو یو آئی ڈی وی 4",
    uuidv6: "یو یو آئی ڈی وی 6",
    nanoid: "نینو آئی ڈی",
    guid: "جی یو آئی ڈی",
    cuid: "سی یو آئی ڈی",
    cuid2: "سی یو آئی ڈی 2",
    ulid: "یو ایل آئی ڈی",
    xid: "ایکس آئی ڈی",
    ksuid: "کے ایس یو آئی ڈی",
    datetime: "آئی ایس او ڈیٹ ٹائم",
    date: "آئی ایس او تاریخ",
    time: "آئی ایس او وقت",
    duration: "آئی ایس او مدت",
    ipv4: "آئی پی وی 4 ایڈریس",
    ipv6: "آئی پی وی 6 ایڈریس",
    cidrv4: "آئی پی وی 4 رینج",
    cidrv6: "آئی پی وی 6 رینج",
    base64: "بیس 64 ان کوڈڈ سٹرنگ",
    base64url: "بیس 64 یو آر ایل ان کوڈڈ سٹرنگ",
    json_string: "جے ایس او این سٹرنگ",
    e164: "ای 164 نمبر",
    jwt: "جے ڈبلیو ٹی",
    template_literal: "ان پٹ"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "نمبر",
    array: "آرے",
    null: "نل"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `غلط ان پٹ: instanceof ${issue2.expected} متوقع تھا، ${received} موصول ہوا`;
        }
        return `غلط ان پٹ: ${expected} متوقع تھا، ${received} موصول ہوا`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `غلط ان پٹ: ${stringifyPrimitive(issue2.values[0])} متوقع تھا`;
        return `غلط آپشن: ${joinValues(issue2.values, "|")} میں سے ایک متوقع تھا`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `بہت بڑا: ${issue2.origin ?? "ویلیو"} کے ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "عناصر"} ہونے متوقع تھے`;
        return `بہت بڑا: ${issue2.origin ?? "ویلیو"} کا ${adj}${issue2.maximum.toString()} ہونا متوقع تھا`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `بہت چھوٹا: ${issue2.origin} کے ${adj}${issue2.minimum.toString()} ${sizing.unit} ہونے متوقع تھے`;
        }
        return `بہت چھوٹا: ${issue2.origin} کا ${adj}${issue2.minimum.toString()} ہونا متوقع تھا`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `غلط سٹرنگ: "${_issue.prefix}" سے شروع ہونا چاہیے`;
        }
        if (_issue.format === "ends_with")
          return `غلط سٹرنگ: "${_issue.suffix}" پر ختم ہونا چاہیے`;
        if (_issue.format === "includes")
          return `غلط سٹرنگ: "${_issue.includes}" شامل ہونا چاہیے`;
        if (_issue.format === "regex")
          return `غلط سٹرنگ: پیٹرن ${_issue.pattern} سے میچ ہونا چاہیے`;
        return `غلط ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `غلط نمبر: ${issue2.divisor} کا مضاعف ہونا چاہیے`;
      case "unrecognized_keys":
        return `غیر تسلیم شدہ کی${issue2.keys.length > 1 ? "ز" : ""}: ${joinValues(issue2.keys, "، ")}`;
      case "invalid_key":
        return `${issue2.origin} میں غلط کی`;
      case "invalid_union":
        return "غلط ان پٹ";
      case "invalid_element":
        return `${issue2.origin} میں غلط ویلیو`;
      default:
        return `غلط ان پٹ`;
    }
  };
};
function ur_default() {
  return {
    localeError: error45()
  };
}

// node_modules/zod/v4/locales/uz.js
var error46 = () => {
  const Sizable = {
    string: { unit: "belgi", verb: "bo‘lishi kerak" },
    file: { unit: "bayt", verb: "bo‘lishi kerak" },
    array: { unit: "element", verb: "bo‘lishi kerak" },
    set: { unit: "element", verb: "bo‘lishi kerak" },
    map: { unit: "yozuv", verb: "bo‘lishi kerak" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "kirish",
    email: "elektron pochta manzili",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO sana va vaqti",
    date: "ISO sana",
    time: "ISO vaqt",
    duration: "ISO davomiylik",
    ipv4: "IPv4 manzil",
    ipv6: "IPv6 manzil",
    mac: "MAC manzil",
    cidrv4: "IPv4 diapazon",
    cidrv6: "IPv6 diapazon",
    base64: "base64 kodlangan satr",
    base64url: "base64url kodlangan satr",
    json_string: "JSON satr",
    e164: "E.164 raqam",
    jwt: "JWT",
    template_literal: "kirish"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "raqam",
    array: "massiv"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Noto‘g‘ri kirish: kutilgan instanceof ${issue2.expected}, qabul qilingan ${received}`;
        }
        return `Noto‘g‘ri kirish: kutilgan ${expected}, qabul qilingan ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Noto‘g‘ri kirish: kutilgan ${stringifyPrimitive(issue2.values[0])}`;
        return `Noto‘g‘ri variant: quyidagilardan biri kutilgan ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Juda katta: kutilgan ${issue2.origin ?? "qiymat"} ${adj}${issue2.maximum.toString()} ${sizing.unit} ${sizing.verb}`;
        return `Juda katta: kutilgan ${issue2.origin ?? "qiymat"} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Juda kichik: kutilgan ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit} ${sizing.verb}`;
        }
        return `Juda kichik: kutilgan ${issue2.origin} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Noto‘g‘ri satr: "${_issue.prefix}" bilan boshlanishi kerak`;
        if (_issue.format === "ends_with")
          return `Noto‘g‘ri satr: "${_issue.suffix}" bilan tugashi kerak`;
        if (_issue.format === "includes")
          return `Noto‘g‘ri satr: "${_issue.includes}" ni o‘z ichiga olishi kerak`;
        if (_issue.format === "regex")
          return `Noto‘g‘ri satr: ${_issue.pattern} shabloniga mos kelishi kerak`;
        return `Noto‘g‘ri ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Noto‘g‘ri raqam: ${issue2.divisor} ning karralisi bo‘lishi kerak`;
      case "unrecognized_keys":
        return `Noma’lum kalit${issue2.keys.length > 1 ? "lar" : ""}: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `${issue2.origin} dagi kalit noto‘g‘ri`;
      case "invalid_union":
        return "Noto‘g‘ri kirish";
      case "invalid_element":
        return `${issue2.origin} da noto‘g‘ri qiymat`;
      default:
        return `Noto‘g‘ri kirish`;
    }
  };
};
function uz_default() {
  return {
    localeError: error46()
  };
}

// node_modules/zod/v4/locales/vi.js
var error47 = () => {
  const Sizable = {
    string: { unit: "ký tự", verb: "có" },
    file: { unit: "byte", verb: "có" },
    array: { unit: "phần tử", verb: "có" },
    set: { unit: "phần tử", verb: "có" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "đầu vào",
    email: "địa chỉ email",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ngày giờ ISO",
    date: "ngày ISO",
    time: "giờ ISO",
    duration: "khoảng thời gian ISO",
    ipv4: "địa chỉ IPv4",
    ipv6: "địa chỉ IPv6",
    cidrv4: "dải IPv4",
    cidrv6: "dải IPv6",
    base64: "chuỗi mã hóa base64",
    base64url: "chuỗi mã hóa base64url",
    json_string: "chuỗi JSON",
    e164: "số E.164",
    jwt: "JWT",
    template_literal: "đầu vào"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "số",
    array: "mảng"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Đầu vào không hợp lệ: mong đợi instanceof ${issue2.expected}, nhận được ${received}`;
        }
        return `Đầu vào không hợp lệ: mong đợi ${expected}, nhận được ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Đầu vào không hợp lệ: mong đợi ${stringifyPrimitive(issue2.values[0])}`;
        return `Tùy chọn không hợp lệ: mong đợi một trong các giá trị ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Quá lớn: mong đợi ${issue2.origin ?? "giá trị"} ${sizing.verb} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "phần tử"}`;
        return `Quá lớn: mong đợi ${issue2.origin ?? "giá trị"} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `Quá nhỏ: mong đợi ${issue2.origin} ${sizing.verb} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `Quá nhỏ: mong đợi ${issue2.origin} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Chuỗi không hợp lệ: phải bắt đầu bằng "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Chuỗi không hợp lệ: phải kết thúc bằng "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Chuỗi không hợp lệ: phải bao gồm "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Chuỗi không hợp lệ: phải khớp với mẫu ${_issue.pattern}`;
        return `${FormatDictionary[_issue.format] ?? issue2.format} không hợp lệ`;
      }
      case "not_multiple_of":
        return `Số không hợp lệ: phải là bội số của ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Khóa không được nhận dạng: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Khóa không hợp lệ trong ${issue2.origin}`;
      case "invalid_union":
        return "Đầu vào không hợp lệ";
      case "invalid_element":
        return `Giá trị không hợp lệ trong ${issue2.origin}`;
      default:
        return `Đầu vào không hợp lệ`;
    }
  };
};
function vi_default() {
  return {
    localeError: error47()
  };
}

// node_modules/zod/v4/locales/zh-CN.js
var error48 = () => {
  const Sizable = {
    string: { unit: "字符", verb: "包含" },
    file: { unit: "字节", verb: "包含" },
    array: { unit: "项", verb: "包含" },
    set: { unit: "项", verb: "包含" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "输入",
    email: "电子邮件",
    url: "URL",
    emoji: "表情符号",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO日期时间",
    date: "ISO日期",
    time: "ISO时间",
    duration: "ISO时长",
    ipv4: "IPv4地址",
    ipv6: "IPv6地址",
    cidrv4: "IPv4网段",
    cidrv6: "IPv6网段",
    base64: "base64编码字符串",
    base64url: "base64url编码字符串",
    json_string: "JSON字符串",
    e164: "E.164号码",
    jwt: "JWT",
    template_literal: "输入"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "数字",
    array: "数组",
    null: "空值(null)"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `无效输入：期望 instanceof ${issue2.expected}，实际接收 ${received}`;
        }
        return `无效输入：期望 ${expected}，实际接收 ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `无效输入：期望 ${stringifyPrimitive(issue2.values[0])}`;
        return `无效选项：期望以下之一 ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `数值过大：期望 ${issue2.origin ?? "值"} ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "个元素"}`;
        return `数值过大：期望 ${issue2.origin ?? "值"} ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `数值过小：期望 ${issue2.origin} ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `数值过小：期望 ${issue2.origin} ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `无效字符串：必须以 "${_issue.prefix}" 开头`;
        if (_issue.format === "ends_with")
          return `无效字符串：必须以 "${_issue.suffix}" 结尾`;
        if (_issue.format === "includes")
          return `无效字符串：必须包含 "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `无效字符串：必须满足正则表达式 ${_issue.pattern}`;
        return `无效${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `无效数字：必须是 ${issue2.divisor} 的倍数`;
      case "unrecognized_keys":
        return `出现未知的键(key): ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `${issue2.origin} 中的键(key)无效`;
      case "invalid_union":
        return "无效输入";
      case "invalid_element":
        return `${issue2.origin} 中包含无效值(value)`;
      default:
        return `无效输入`;
    }
  };
};
function zh_CN_default() {
  return {
    localeError: error48()
  };
}

// node_modules/zod/v4/locales/zh-TW.js
var error49 = () => {
  const Sizable = {
    string: { unit: "字元", verb: "擁有" },
    file: { unit: "位元組", verb: "擁有" },
    array: { unit: "項目", verb: "擁有" },
    set: { unit: "項目", verb: "擁有" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "輸入",
    email: "郵件地址",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "ISO 日期時間",
    date: "ISO 日期",
    time: "ISO 時間",
    duration: "ISO 期間",
    ipv4: "IPv4 位址",
    ipv6: "IPv6 位址",
    cidrv4: "IPv4 範圍",
    cidrv6: "IPv6 範圍",
    base64: "base64 編碼字串",
    base64url: "base64url 編碼字串",
    json_string: "JSON 字串",
    e164: "E.164 數值",
    jwt: "JWT",
    template_literal: "輸入"
  };
  const TypeDictionary = {
    nan: "NaN"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `無效的輸入值：預期為 instanceof ${issue2.expected}，但收到 ${received}`;
        }
        return `無效的輸入值：預期為 ${expected}，但收到 ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `無效的輸入值：預期為 ${stringifyPrimitive(issue2.values[0])}`;
        return `無效的選項：預期為以下其中之一 ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `數值過大：預期 ${issue2.origin ?? "值"} 應為 ${adj}${issue2.maximum.toString()} ${sizing.unit ?? "個元素"}`;
        return `數值過大：預期 ${issue2.origin ?? "值"} 應為 ${adj}${issue2.maximum.toString()}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing) {
          return `數值過小：預期 ${issue2.origin} 應為 ${adj}${issue2.minimum.toString()} ${sizing.unit}`;
        }
        return `數值過小：預期 ${issue2.origin} 應為 ${adj}${issue2.minimum.toString()}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with") {
          return `無效的字串：必須以 "${_issue.prefix}" 開頭`;
        }
        if (_issue.format === "ends_with")
          return `無效的字串：必須以 "${_issue.suffix}" 結尾`;
        if (_issue.format === "includes")
          return `無效的字串：必須包含 "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `無效的字串：必須符合格式 ${_issue.pattern}`;
        return `無效的 ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `無效的數字：必須為 ${issue2.divisor} 的倍數`;
      case "unrecognized_keys":
        return `無法識別的鍵值${issue2.keys.length > 1 ? "們" : ""}：${joinValues(issue2.keys, "、")}`;
      case "invalid_key":
        return `${issue2.origin} 中有無效的鍵值`;
      case "invalid_union":
        return "無效的輸入值";
      case "invalid_element":
        return `${issue2.origin} 中有無效的值`;
      default:
        return `無效的輸入值`;
    }
  };
};
function zh_TW_default() {
  return {
    localeError: error49()
  };
}

// node_modules/zod/v4/locales/yo.js
var error50 = () => {
  const Sizable = {
    string: { unit: "àmi", verb: "ní" },
    file: { unit: "bytes", verb: "ní" },
    array: { unit: "nkan", verb: "ní" },
    set: { unit: "nkan", verb: "ní" }
  };
  function getSizing(origin) {
    return Sizable[origin] ?? null;
  }
  const FormatDictionary = {
    regex: "ẹ̀rọ ìbáwọlé",
    email: "àdírẹ́sì ìmẹ́lì",
    url: "URL",
    emoji: "emoji",
    uuid: "UUID",
    uuidv4: "UUIDv4",
    uuidv6: "UUIDv6",
    nanoid: "nanoid",
    guid: "GUID",
    cuid: "cuid",
    cuid2: "cuid2",
    ulid: "ULID",
    xid: "XID",
    ksuid: "KSUID",
    datetime: "àkókò ISO",
    date: "ọjọ́ ISO",
    time: "àkókò ISO",
    duration: "àkókò tó pé ISO",
    ipv4: "àdírẹ́sì IPv4",
    ipv6: "àdírẹ́sì IPv6",
    cidrv4: "àgbègbè IPv4",
    cidrv6: "àgbègbè IPv6",
    base64: "ọ̀rọ̀ tí a kọ́ ní base64",
    base64url: "ọ̀rọ̀ base64url",
    json_string: "ọ̀rọ̀ JSON",
    e164: "nọ́mbà E.164",
    jwt: "JWT",
    template_literal: "ẹ̀rọ ìbáwọlé"
  };
  const TypeDictionary = {
    nan: "NaN",
    number: "nọ́mbà",
    array: "akopọ"
  };
  return (issue2) => {
    switch (issue2.code) {
      case "invalid_type": {
        const expected = TypeDictionary[issue2.expected] ?? issue2.expected;
        const receivedType = parsedType(issue2.input);
        const received = TypeDictionary[receivedType] ?? receivedType;
        if (/^[A-Z]/.test(issue2.expected)) {
          return `Ìbáwọlé aṣìṣe: a ní láti fi instanceof ${issue2.expected}, àmọ̀ a rí ${received}`;
        }
        return `Ìbáwọlé aṣìṣe: a ní láti fi ${expected}, àmọ̀ a rí ${received}`;
      }
      case "invalid_value":
        if (issue2.values.length === 1)
          return `Ìbáwọlé aṣìṣe: a ní láti fi ${stringifyPrimitive(issue2.values[0])}`;
        return `Àṣàyàn aṣìṣe: yan ọ̀kan lára ${joinValues(issue2.values, "|")}`;
      case "too_big": {
        const adj = issue2.inclusive ? "<=" : "<";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Tó pọ̀ jù: a ní láti jẹ́ pé ${issue2.origin ?? "iye"} ${sizing.verb} ${adj}${issue2.maximum} ${sizing.unit}`;
        return `Tó pọ̀ jù: a ní láti jẹ́ ${adj}${issue2.maximum}`;
      }
      case "too_small": {
        const adj = issue2.inclusive ? ">=" : ">";
        const sizing = getSizing(issue2.origin);
        if (sizing)
          return `Kéré ju: a ní láti jẹ́ pé ${issue2.origin} ${sizing.verb} ${adj}${issue2.minimum} ${sizing.unit}`;
        return `Kéré ju: a ní láti jẹ́ ${adj}${issue2.minimum}`;
      }
      case "invalid_format": {
        const _issue = issue2;
        if (_issue.format === "starts_with")
          return `Ọ̀rọ̀ aṣìṣe: gbọ́dọ̀ bẹ̀rẹ̀ pẹ̀lú "${_issue.prefix}"`;
        if (_issue.format === "ends_with")
          return `Ọ̀rọ̀ aṣìṣe: gbọ́dọ̀ parí pẹ̀lú "${_issue.suffix}"`;
        if (_issue.format === "includes")
          return `Ọ̀rọ̀ aṣìṣe: gbọ́dọ̀ ní "${_issue.includes}"`;
        if (_issue.format === "regex")
          return `Ọ̀rọ̀ aṣìṣe: gbọ́dọ̀ bá àpẹẹrẹ mu ${_issue.pattern}`;
        return `Aṣìṣe: ${FormatDictionary[_issue.format] ?? issue2.format}`;
      }
      case "not_multiple_of":
        return `Nọ́mbà aṣìṣe: gbọ́dọ̀ jẹ́ èyà pípín ti ${issue2.divisor}`;
      case "unrecognized_keys":
        return `Bọtìnì àìmọ̀: ${joinValues(issue2.keys, ", ")}`;
      case "invalid_key":
        return `Bọtìnì aṣìṣe nínú ${issue2.origin}`;
      case "invalid_union":
        return "Ìbáwọlé aṣìṣe";
      case "invalid_element":
        return `Iye aṣìṣe nínú ${issue2.origin}`;
      default:
        return "Ìbáwọlé aṣìṣe";
    }
  };
};
function yo_default() {
  return {
    localeError: error50()
  };
}

// node_modules/zod/v4/core/registries.js
var _a2;
var $output = /* @__PURE__ */ Symbol("ZodOutput");
var $input = /* @__PURE__ */ Symbol("ZodInput");
var $ZodRegistry = class {
  constructor() {
    this._map = /* @__PURE__ */ new WeakMap();
    this._idmap = /* @__PURE__ */ new Map();
  }
  add(schema, ..._meta) {
    const meta3 = _meta[0];
    this._map.set(schema, meta3);
    if (meta3 && typeof meta3 === "object" && "id" in meta3) {
      this._idmap.set(meta3.id, schema);
    }
    return this;
  }
  clear() {
    this._map = /* @__PURE__ */ new WeakMap();
    this._idmap = /* @__PURE__ */ new Map();
    return this;
  }
  remove(schema) {
    const meta3 = this._map.get(schema);
    if (meta3 && typeof meta3 === "object" && "id" in meta3) {
      this._idmap.delete(meta3.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : void 0;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
};
function registry() {
  return new $ZodRegistry();
}
(_a2 = globalThis).__zod_globalRegistry ?? (_a2.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;

// node_modules/zod/v4/core/api.js
// @__NO_SIDE_EFFECTS__
function _string(Class2, params) {
  return new Class2({
    type: "string",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _coercedString(Class2, params) {
  return new Class2({
    type: "string",
    coerce: true,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _email(Class2, params) {
  return new Class2({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _guid(Class2, params) {
  return new Class2({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class2, params) {
  return new Class2({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class2, params) {
  return new Class2({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class2, params) {
  return new Class2({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class2, params) {
  return new Class2({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _url(Class2, params) {
  return new Class2({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _emoji2(Class2, params) {
  return new Class2({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class2, params) {
  return new Class2({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cuid(Class2, params) {
  return new Class2({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class2, params) {
  return new Class2({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class2, params) {
  return new Class2({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _xid(Class2, params) {
  return new Class2({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class2, params) {
  return new Class2({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class2, params) {
  return new Class2({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class2, params) {
  return new Class2({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _mac(Class2, params) {
  return new Class2({
    type: "string",
    format: "mac",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class2, params) {
  return new Class2({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class2, params) {
  return new Class2({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _base64(Class2, params) {
  return new Class2({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class2, params) {
  return new Class2({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _e164(Class2, params) {
  return new Class2({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class2, params) {
  return new Class2({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
var TimePrecision = {
  Any: null,
  Minute: -1,
  Second: 0,
  Millisecond: 3,
  Microsecond: 6
};
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class2, params) {
  return new Class2({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class2, params) {
  return new Class2({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class2, params) {
  return new Class2({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class2, params) {
  return new Class2({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _number(Class2, params) {
  return new Class2({
    type: "number",
    checks: [],
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _coercedNumber(Class2, params) {
  return new Class2({
    type: "number",
    coerce: true,
    checks: [],
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _int(Class2, params) {
  return new Class2({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _float32(Class2, params) {
  return new Class2({
    type: "number",
    check: "number_format",
    abort: false,
    format: "float32",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _float64(Class2, params) {
  return new Class2({
    type: "number",
    check: "number_format",
    abort: false,
    format: "float64",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _int32(Class2, params) {
  return new Class2({
    type: "number",
    check: "number_format",
    abort: false,
    format: "int32",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uint32(Class2, params) {
  return new Class2({
    type: "number",
    check: "number_format",
    abort: false,
    format: "uint32",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class2, params) {
  return new Class2({
    type: "boolean",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _coercedBoolean(Class2, params) {
  return new Class2({
    type: "boolean",
    coerce: true,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _bigint(Class2, params) {
  return new Class2({
    type: "bigint",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _coercedBigint(Class2, params) {
  return new Class2({
    type: "bigint",
    coerce: true,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _int64(Class2, params) {
  return new Class2({
    type: "bigint",
    check: "bigint_format",
    abort: false,
    format: "int64",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uint64(Class2, params) {
  return new Class2({
    type: "bigint",
    check: "bigint_format",
    abort: false,
    format: "uint64",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _symbol(Class2, params) {
  return new Class2({
    type: "symbol",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _undefined2(Class2, params) {
  return new Class2({
    type: "undefined",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _null2(Class2, params) {
  return new Class2({
    type: "null",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _any(Class2) {
  return new Class2({
    type: "any"
  });
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class2) {
  return new Class2({
    type: "unknown"
  });
}
// @__NO_SIDE_EFFECTS__
function _never(Class2, params) {
  return new Class2({
    type: "never",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _void(Class2, params) {
  return new Class2({
    type: "void",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _date(Class2, params) {
  return new Class2({
    type: "date",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _coercedDate(Class2, params) {
  return new Class2({
    type: "date",
    coerce: true,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _nan(Class2, params) {
  return new Class2({
    type: "nan",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
// @__NO_SIDE_EFFECTS__
function _positive(params) {
  return /* @__PURE__ */ _gt(0, params);
}
// @__NO_SIDE_EFFECTS__
function _negative(params) {
  return /* @__PURE__ */ _lt(0, params);
}
// @__NO_SIDE_EFFECTS__
function _nonpositive(params) {
  return /* @__PURE__ */ _lte(0, params);
}
// @__NO_SIDE_EFFECTS__
function _nonnegative(params) {
  return /* @__PURE__ */ _gte(0, params);
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
// @__NO_SIDE_EFFECTS__
function _maxSize(maximum, params) {
  return new $ZodCheckMaxSize({
    check: "max_size",
    ...normalizeParams(params),
    maximum
  });
}
// @__NO_SIDE_EFFECTS__
function _minSize(minimum, params) {
  return new $ZodCheckMinSize({
    check: "min_size",
    ...normalizeParams(params),
    minimum
  });
}
// @__NO_SIDE_EFFECTS__
function _size(size, params) {
  return new $ZodCheckSizeEquals({
    check: "size_equals",
    ...normalizeParams(params),
    size
  });
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
// @__NO_SIDE_EFFECTS__
function _property(property, schema, params) {
  return new $ZodCheckProperty({
    check: "property",
    property,
    schema,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _mime(types, params) {
  return new $ZodCheckMimeType({
    check: "mime_type",
    mime: types,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
  return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
  return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
  return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
  return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
  return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class2, element, params) {
  return new Class2({
    type: "array",
    element,
    // get element() {
    //   return element;
    // },
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _union(Class2, options, params) {
  return new Class2({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
function _xor(Class2, options, params) {
  return new Class2({
    type: "union",
    options,
    inclusive: false,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _discriminatedUnion(Class2, discriminator, options, params) {
  return new Class2({
    type: "union",
    options,
    discriminator,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _intersection(Class2, left, right) {
  return new Class2({
    type: "intersection",
    left,
    right
  });
}
// @__NO_SIDE_EFFECTS__
function _tuple(Class2, items, _paramsOrRest, _params) {
  const hasRest = _paramsOrRest instanceof $ZodType;
  const params = hasRest ? _params : _paramsOrRest;
  const rest = hasRest ? _paramsOrRest : null;
  return new Class2({
    type: "tuple",
    items,
    rest,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _record(Class2, keyType, valueType, params) {
  return new Class2({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _map(Class2, keyType, valueType, params) {
  return new Class2({
    type: "map",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _set(Class2, valueType, params) {
  return new Class2({
    type: "set",
    valueType,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _enum(Class2, values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new Class2({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _nativeEnum(Class2, entries, params) {
  return new Class2({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _literal(Class2, value, params) {
  return new Class2({
    type: "literal",
    values: Array.isArray(value) ? value : [value],
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _file(Class2, params) {
  return new Class2({
    type: "file",
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _transform(Class2, fn) {
  return new Class2({
    type: "transform",
    transform: fn
  });
}
// @__NO_SIDE_EFFECTS__
function _optional(Class2, innerType) {
  return new Class2({
    type: "optional",
    innerType
  });
}
// @__NO_SIDE_EFFECTS__
function _nullable(Class2, innerType) {
  return new Class2({
    type: "nullable",
    innerType
  });
}
// @__NO_SIDE_EFFECTS__
function _default(Class2, innerType, defaultValue) {
  return new Class2({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
// @__NO_SIDE_EFFECTS__
function _nonoptional(Class2, innerType, params) {
  return new Class2({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _success(Class2, innerType) {
  return new Class2({
    type: "success",
    innerType
  });
}
// @__NO_SIDE_EFFECTS__
function _catch(Class2, innerType, catchValue) {
  return new Class2({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : () => catchValue
  });
}
// @__NO_SIDE_EFFECTS__
function _pipe(Class2, in_, out) {
  return new Class2({
    type: "pipe",
    in: in_,
    out
  });
}
// @__NO_SIDE_EFFECTS__
function _readonly(Class2, innerType) {
  return new Class2({
    type: "readonly",
    innerType
  });
}
// @__NO_SIDE_EFFECTS__
function _templateLiteral(Class2, parts, params) {
  return new Class2({
    type: "template_literal",
    parts,
    ...normalizeParams(params)
  });
}
// @__NO_SIDE_EFFECTS__
function _lazy(Class2, getter) {
  return new Class2({
    type: "lazy",
    getter
  });
}
// @__NO_SIDE_EFFECTS__
function _promise(Class2, innerType) {
  return new Class2({
    type: "promise",
    innerType
  });
}
// @__NO_SIDE_EFFECTS__
function _custom(Class2, fn, _params) {
  const norm = normalizeParams(_params);
  norm.abort ?? (norm.abort = true);
  const schema = new Class2({
    type: "custom",
    check: "custom",
    fn,
    ...norm
  });
  return schema;
}
// @__NO_SIDE_EFFECTS__
function _refine(Class2, fn, _params) {
  const schema = new Class2({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
  const ch = /* @__PURE__ */ _check((payload) => {
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, ch._zod.def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
// @__NO_SIDE_EFFECTS__
function describe(description) {
  const ch = new $ZodCheck({ check: "describe" });
  ch._zod.onattach = [
    (inst) => {
      const existing = globalRegistry.get(inst) ?? {};
      globalRegistry.add(inst, { ...existing, description });
    }
  ];
  ch._zod.check = () => {
  };
  return ch;
}
// @__NO_SIDE_EFFECTS__
function meta(metadata) {
  const ch = new $ZodCheck({ check: "meta" });
  ch._zod.onattach = [
    (inst) => {
      const existing = globalRegistry.get(inst) ?? {};
      globalRegistry.add(inst, { ...existing, ...metadata });
    }
  ];
  ch._zod.check = () => {
  };
  return ch;
}
// @__NO_SIDE_EFFECTS__
function _stringbool(Classes, _params) {
  const params = normalizeParams(_params);
  let truthyArray = params.truthy ?? ["true", "1", "yes", "on", "y", "enabled"];
  let falsyArray = params.falsy ?? ["false", "0", "no", "off", "n", "disabled"];
  if (params.case !== "sensitive") {
    truthyArray = truthyArray.map((v) => typeof v === "string" ? v.toLowerCase() : v);
    falsyArray = falsyArray.map((v) => typeof v === "string" ? v.toLowerCase() : v);
  }
  const truthySet = new Set(truthyArray);
  const falsySet = new Set(falsyArray);
  const _Codec = Classes.Codec ?? $ZodCodec;
  const _Boolean = Classes.Boolean ?? $ZodBoolean;
  const _String = Classes.String ?? $ZodString;
  const stringSchema = new _String({ type: "string", error: params.error });
  const booleanSchema = new _Boolean({ type: "boolean", error: params.error });
  const codec2 = new _Codec({
    type: "pipe",
    in: stringSchema,
    out: booleanSchema,
    transform: ((input, payload) => {
      let data = input;
      if (params.case !== "sensitive")
        data = data.toLowerCase();
      if (truthySet.has(data)) {
        return true;
      } else if (falsySet.has(data)) {
        return false;
      } else {
        payload.issues.push({
          code: "invalid_value",
          expected: "stringbool",
          values: [...truthySet, ...falsySet],
          input: payload.value,
          inst: codec2,
          continue: false
        });
        return {};
      }
    }),
    reverseTransform: ((input, _payload) => {
      if (input === true) {
        return truthyArray[0] || "true";
      } else {
        return falsyArray[0] || "false";
      }
    }),
    error: params.error
  });
  return codec2;
}
// @__NO_SIDE_EFFECTS__
function _stringFormat(Class2, format, fnOrRegex, _params = {}) {
  const params = normalizeParams(_params);
  const def = {
    ...normalizeParams(_params),
    check: "string_format",
    type: "string",
    format,
    fn: typeof fnOrRegex === "function" ? fnOrRegex : (val) => fnOrRegex.test(val),
    ...params
  };
  if (fnOrRegex instanceof RegExp) {
    def.pattern = fnOrRegex;
  }
  const inst = new Class2(def);
  return inst;
}

// node_modules/zod/v4/core/to-json-schema.js
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {
    }),
    io: params?.io ?? "output",
    counter: 0,
    seen: /* @__PURE__ */ new Map(),
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    external: params?.external ?? void 0
  };
}
function process(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a3;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: void 0, path: _params.path };
  ctx.seen.set(schema, result);
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      process(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta3 = ctx.metadataRegistry.get(schema);
  if (meta3)
    Object.assign(result.schema, meta3);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a3 = result.schema).default ?? (_a3.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const idToSchema = /* @__PURE__ */ new Map();
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id2) => id2);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${id}` };
    }
    if (entry[1] === root) {
      return { ref: "#" };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + defId };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema2 = seen.schema;
    for (const key in schema2) {
      delete schema2[key];
    }
    schema2.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
        continue;
      }
    }
  }
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema2 = seen.def ?? seen.schema;
    const _cached = { ...schema2 };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema2.allOf = schema2.allOf ?? [];
        schema2.allOf.push(refSchema);
      } else {
        Object.assign(schema2, refSchema);
      }
      Object.assign(schema2, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema2) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema2[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema2) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema2[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema2[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema2.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema2) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema2[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema2[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema2,
      path: seen.path ?? []
    });
  };
  for (const entry of [...ctx.seen.entries()].reverse()) {
    flattenRef(entry[0]);
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") {
  } else {
  }
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  Object.assign(result, root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== void 0 && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (seen.def && seen.defId) {
      if (seen.def.id === seen.defId)
        delete seen.def.id;
      defs[seen.defId] = seen.def;
    }
  }
  if (ctx.external) {
  } else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  process(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  process(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};

// node_modules/zod/v4/core/json-schema-processors.js
var formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
  // do not set
};
var stringProcessor = (schema, ctx, _json, _params) => {
  const json2 = _json;
  json2.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding } = schema._zod.bag;
  if (typeof minimum === "number")
    json2.minLength = minimum;
  if (typeof maximum === "number")
    json2.maxLength = maximum;
  if (format) {
    json2.format = formatMap[format] ?? format;
    if (json2.format === "")
      delete json2.format;
    if (format === "time") {
      delete json2.format;
    }
  }
  if (contentEncoding)
    json2.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const regexes = [...patterns];
    if (regexes.length === 1)
      json2.pattern = regexes[0].source;
    else if (regexes.length > 1) {
      json2.allOf = [
        ...regexes.map((regex) => ({
          ...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
var numberProcessor = (schema, ctx, _json, _params) => {
  const json2 = _json;
  const { minimum, maximum, format, multipleOf, exclusiveMaximum, exclusiveMinimum } = schema._zod.bag;
  if (typeof format === "string" && format.includes("int"))
    json2.type = "integer";
  else
    json2.type = "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json2.minimum = exclusiveMinimum;
      json2.exclusiveMinimum = true;
    } else {
      json2.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json2.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json2.maximum = exclusiveMaximum;
      json2.exclusiveMaximum = true;
    } else {
      json2.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json2.maximum = maximum;
  }
  if (typeof multipleOf === "number")
    json2.multipleOf = multipleOf;
};
var booleanProcessor = (_schema, _ctx, json2, _params) => {
  json2.type = "boolean";
};
var bigintProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("BigInt cannot be represented in JSON Schema");
  }
};
var symbolProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Symbols cannot be represented in JSON Schema");
  }
};
var nullProcessor = (_schema, ctx, json2, _params) => {
  if (ctx.target === "openapi-3.0") {
    json2.type = "string";
    json2.nullable = true;
    json2.enum = [null];
  } else {
    json2.type = "null";
  }
};
var undefinedProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Undefined cannot be represented in JSON Schema");
  }
};
var voidProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Void cannot be represented in JSON Schema");
  }
};
var neverProcessor = (_schema, _ctx, json2, _params) => {
  json2.not = {};
};
var anyProcessor = (_schema, _ctx, _json, _params) => {
};
var unknownProcessor = (_schema, _ctx, _json, _params) => {
};
var dateProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Date cannot be represented in JSON Schema");
  }
};
var enumProcessor = (schema, _ctx, json2, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.every((v) => typeof v === "number"))
    json2.type = "number";
  if (values.every((v) => typeof v === "string"))
    json2.type = "string";
  json2.enum = values;
};
var literalProcessor = (schema, ctx, json2, _params) => {
  const def = schema._zod.def;
  const vals = [];
  for (const val of def.values) {
    if (val === void 0) {
      if (ctx.unrepresentable === "throw") {
        throw new Error("Literal `undefined` cannot be represented in JSON Schema");
      } else {
      }
    } else if (typeof val === "bigint") {
      if (ctx.unrepresentable === "throw") {
        throw new Error("BigInt literals cannot be represented in JSON Schema");
      } else {
        vals.push(Number(val));
      }
    } else {
      vals.push(val);
    }
  }
  if (vals.length === 0) {
  } else if (vals.length === 1) {
    const val = vals[0];
    json2.type = val === null ? "null" : typeof val;
    if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") {
      json2.enum = [val];
    } else {
      json2.const = val;
    }
  } else {
    if (vals.every((v) => typeof v === "number"))
      json2.type = "number";
    if (vals.every((v) => typeof v === "string"))
      json2.type = "string";
    if (vals.every((v) => typeof v === "boolean"))
      json2.type = "boolean";
    if (vals.every((v) => v === null))
      json2.type = "null";
    json2.enum = vals;
  }
};
var nanProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("NaN cannot be represented in JSON Schema");
  }
};
var templateLiteralProcessor = (schema, _ctx, json2, _params) => {
  const _json = json2;
  const pattern = schema._zod.pattern;
  if (!pattern)
    throw new Error("Pattern not found in template literal");
  _json.type = "string";
  _json.pattern = pattern.source;
};
var fileProcessor = (schema, _ctx, json2, _params) => {
  const _json = json2;
  const file2 = {
    type: "string",
    format: "binary",
    contentEncoding: "binary"
  };
  const { minimum, maximum, mime } = schema._zod.bag;
  if (minimum !== void 0)
    file2.minLength = minimum;
  if (maximum !== void 0)
    file2.maxLength = maximum;
  if (mime) {
    if (mime.length === 1) {
      file2.contentMediaType = mime[0];
      Object.assign(_json, file2);
    } else {
      Object.assign(_json, file2);
      _json.anyOf = mime.map((m) => ({ contentMediaType: m }));
    }
  } else {
    Object.assign(_json, file2);
  }
};
var successProcessor = (_schema, _ctx, json2, _params) => {
  json2.type = "boolean";
};
var customProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Custom types cannot be represented in JSON Schema");
  }
};
var functionProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Function types cannot be represented in JSON Schema");
  }
};
var transformProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Transforms cannot be represented in JSON Schema");
  }
};
var mapProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Map cannot be represented in JSON Schema");
  }
};
var setProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Set cannot be represented in JSON Schema");
  }
};
var arrayProcessor = (schema, ctx, _json, params) => {
  const json2 = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json2.minItems = minimum;
  if (typeof maximum === "number")
    json2.maxItems = maximum;
  json2.type = "array";
  json2.items = process(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
var objectProcessor = (schema, ctx, _json, params) => {
  const json2 = _json;
  const def = schema._zod.def;
  json2.type = "object";
  json2.properties = {};
  const shape = def.shape;
  for (const key in shape) {
    json2.properties[key] = process(shape[key], ctx, {
      ...params,
      path: [...params.path, "properties", key]
    });
  }
  const allKeys = new Set(Object.keys(shape));
  const requiredKeys = new Set([...allKeys].filter((key) => {
    const v = def.shape[key]._zod;
    if (ctx.io === "input") {
      return v.optin === void 0;
    } else {
      return v.optout === void 0;
    }
  }));
  if (requiredKeys.size > 0) {
    json2.required = Array.from(requiredKeys);
  }
  if (def.catchall?._zod.def.type === "never") {
    json2.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx.io === "output")
      json2.additionalProperties = false;
  } else if (def.catchall) {
    json2.additionalProperties = process(def.catchall, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
var unionProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => process(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json2.oneOf = options;
  } else {
    json2.anyOf = options;
  }
};
var intersectionProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  const a = process(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = process(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json2.allOf = allOf;
};
var tupleProcessor = (schema, ctx, _json, params) => {
  const json2 = _json;
  const def = schema._zod.def;
  json2.type = "array";
  const prefixPath = ctx.target === "draft-2020-12" ? "prefixItems" : "items";
  const restPath = ctx.target === "draft-2020-12" ? "items" : ctx.target === "openapi-3.0" ? "items" : "additionalItems";
  const prefixItems = def.items.map((x, i) => process(x, ctx, {
    ...params,
    path: [...params.path, prefixPath, i]
  }));
  const rest = def.rest ? process(def.rest, ctx, {
    ...params,
    path: [...params.path, restPath, ...ctx.target === "openapi-3.0" ? [def.items.length] : []]
  }) : null;
  if (ctx.target === "draft-2020-12") {
    json2.prefixItems = prefixItems;
    if (rest) {
      json2.items = rest;
    }
  } else if (ctx.target === "openapi-3.0") {
    json2.items = {
      anyOf: prefixItems
    };
    if (rest) {
      json2.items.anyOf.push(rest);
    }
    json2.minItems = prefixItems.length;
    if (!rest) {
      json2.maxItems = prefixItems.length;
    }
  } else {
    json2.items = prefixItems;
    if (rest) {
      json2.additionalItems = rest;
    }
  }
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json2.minItems = minimum;
  if (typeof maximum === "number")
    json2.maxItems = maximum;
};
var recordProcessor = (schema, ctx, _json, params) => {
  const json2 = _json;
  const def = schema._zod.def;
  json2.type = "object";
  const keyType = def.keyType;
  const keyBag = keyType._zod.bag;
  const patterns = keyBag?.patterns;
  if (def.mode === "loose" && patterns && patterns.size > 0) {
    const valueSchema = process(def.valueType, ctx, {
      ...params,
      path: [...params.path, "patternProperties", "*"]
    });
    json2.patternProperties = {};
    for (const pattern of patterns) {
      json2.patternProperties[pattern.source] = valueSchema;
    }
  } else {
    if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
      json2.propertyNames = process(def.keyType, ctx, {
        ...params,
        path: [...params.path, "propertyNames"]
      });
    }
    json2.additionalProperties = process(def.valueType, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
  const keyValues = keyType._zod.values;
  if (keyValues) {
    const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
    if (validKeyValues.length > 0) {
      json2.required = validKeyValues;
    }
  }
};
var nullableProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  const inner = process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json2.nullable = true;
  } else {
    json2.anyOf = [inner, { type: "null" }];
  }
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var defaultProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json2.default = JSON.parse(JSON.stringify(def.defaultValue));
};
var prefaultProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io === "input")
    json2._prefault = JSON.parse(JSON.stringify(def.defaultValue));
};
var catchProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(void 0);
  } catch {
    throw new Error("Dynamic catch values are not supported in JSON Schema");
  }
  json2.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  process(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json2, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json2.readOnly = true;
};
var promiseProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var lazyProcessor = (schema, ctx, _json, params) => {
  const innerType = schema._zod.innerType;
  process(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var allProcessors = {
  string: stringProcessor,
  number: numberProcessor,
  boolean: booleanProcessor,
  bigint: bigintProcessor,
  symbol: symbolProcessor,
  null: nullProcessor,
  undefined: undefinedProcessor,
  void: voidProcessor,
  never: neverProcessor,
  any: anyProcessor,
  unknown: unknownProcessor,
  date: dateProcessor,
  enum: enumProcessor,
  literal: literalProcessor,
  nan: nanProcessor,
  template_literal: templateLiteralProcessor,
  file: fileProcessor,
  success: successProcessor,
  custom: customProcessor,
  function: functionProcessor,
  transform: transformProcessor,
  map: mapProcessor,
  set: setProcessor,
  array: arrayProcessor,
  object: objectProcessor,
  union: unionProcessor,
  intersection: intersectionProcessor,
  tuple: tupleProcessor,
  record: recordProcessor,
  nullable: nullableProcessor,
  nonoptional: nonoptionalProcessor,
  default: defaultProcessor,
  prefault: prefaultProcessor,
  catch: catchProcessor,
  pipe: pipeProcessor,
  readonly: readonlyProcessor,
  promise: promiseProcessor,
  optional: optionalProcessor,
  lazy: lazyProcessor
};
function toJSONSchema(input, params) {
  if ("_idmap" in input) {
    const registry2 = input;
    const ctx2 = initializeContext({ ...params, processors: allProcessors });
    const defs = {};
    for (const entry of registry2._idmap.entries()) {
      const [_, schema] = entry;
      process(schema, ctx2);
    }
    const schemas = {};
    const external = {
      registry: registry2,
      uri: params?.uri,
      defs
    };
    ctx2.external = external;
    for (const entry of registry2._idmap.entries()) {
      const [key, schema] = entry;
      extractDefs(ctx2, schema);
      schemas[key] = finalize(ctx2, schema);
    }
    if (Object.keys(defs).length > 0) {
      const defsSegment = ctx2.target === "draft-2020-12" ? "$defs" : "definitions";
      schemas.__shared = {
        [defsSegment]: defs
      };
    }
    return { schemas };
  }
  const ctx = initializeContext({ ...params, processors: allProcessors });
  process(input, ctx);
  extractDefs(ctx, input);
  return finalize(ctx, input);
}

// node_modules/zod/v4/core/json-schema-generator.js
var JSONSchemaGenerator = class {
  /** @deprecated Access via ctx instead */
  get metadataRegistry() {
    return this.ctx.metadataRegistry;
  }
  /** @deprecated Access via ctx instead */
  get target() {
    return this.ctx.target;
  }
  /** @deprecated Access via ctx instead */
  get unrepresentable() {
    return this.ctx.unrepresentable;
  }
  /** @deprecated Access via ctx instead */
  get override() {
    return this.ctx.override;
  }
  /** @deprecated Access via ctx instead */
  get io() {
    return this.ctx.io;
  }
  /** @deprecated Access via ctx instead */
  get counter() {
    return this.ctx.counter;
  }
  set counter(value) {
    this.ctx.counter = value;
  }
  /** @deprecated Access via ctx instead */
  get seen() {
    return this.ctx.seen;
  }
  constructor(params) {
    let normalizedTarget = params?.target ?? "draft-2020-12";
    if (normalizedTarget === "draft-4")
      normalizedTarget = "draft-04";
    if (normalizedTarget === "draft-7")
      normalizedTarget = "draft-07";
    this.ctx = initializeContext({
      processors: allProcessors,
      target: normalizedTarget,
      ...params?.metadata && { metadata: params.metadata },
      ...params?.unrepresentable && { unrepresentable: params.unrepresentable },
      ...params?.override && { override: params.override },
      ...params?.io && { io: params.io }
    });
  }
  /**
   * Process a schema to prepare it for JSON Schema generation.
   * This must be called before emit().
   */
  process(schema, _params = { path: [], schemaPath: [] }) {
    return process(schema, this.ctx, _params);
  }
  /**
   * Emit the final JSON Schema after processing.
   * Must call process() first.
   */
  emit(schema, _params) {
    if (_params) {
      if (_params.cycles)
        this.ctx.cycles = _params.cycles;
      if (_params.reused)
        this.ctx.reused = _params.reused;
      if (_params.external)
        this.ctx.external = _params.external;
    }
    extractDefs(this.ctx, schema);
    const result = finalize(this.ctx, schema);
    const { "~standard": _, ...plainResult } = result;
    return plainResult;
  }
};

// node_modules/zod/v4/core/json-schema.js
var json_schema_exports = {};

// node_modules/zod/v4/classic/schemas.js
var schemas_exports2 = {};
__export(schemas_exports2, {
  ZodAny: () => ZodAny,
  ZodArray: () => ZodArray,
  ZodBase64: () => ZodBase64,
  ZodBase64URL: () => ZodBase64URL,
  ZodBigInt: () => ZodBigInt,
  ZodBigIntFormat: () => ZodBigIntFormat,
  ZodBoolean: () => ZodBoolean,
  ZodCIDRv4: () => ZodCIDRv4,
  ZodCIDRv6: () => ZodCIDRv6,
  ZodCUID: () => ZodCUID,
  ZodCUID2: () => ZodCUID2,
  ZodCatch: () => ZodCatch,
  ZodCodec: () => ZodCodec,
  ZodCustom: () => ZodCustom,
  ZodCustomStringFormat: () => ZodCustomStringFormat,
  ZodDate: () => ZodDate,
  ZodDefault: () => ZodDefault,
  ZodDiscriminatedUnion: () => ZodDiscriminatedUnion,
  ZodE164: () => ZodE164,
  ZodEmail: () => ZodEmail,
  ZodEmoji: () => ZodEmoji,
  ZodEnum: () => ZodEnum,
  ZodExactOptional: () => ZodExactOptional,
  ZodFile: () => ZodFile,
  ZodFunction: () => ZodFunction,
  ZodGUID: () => ZodGUID,
  ZodIPv4: () => ZodIPv4,
  ZodIPv6: () => ZodIPv6,
  ZodIntersection: () => ZodIntersection,
  ZodJWT: () => ZodJWT,
  ZodKSUID: () => ZodKSUID,
  ZodLazy: () => ZodLazy,
  ZodLiteral: () => ZodLiteral,
  ZodMAC: () => ZodMAC,
  ZodMap: () => ZodMap,
  ZodNaN: () => ZodNaN,
  ZodNanoID: () => ZodNanoID,
  ZodNever: () => ZodNever,
  ZodNonOptional: () => ZodNonOptional,
  ZodNull: () => ZodNull,
  ZodNullable: () => ZodNullable,
  ZodNumber: () => ZodNumber,
  ZodNumberFormat: () => ZodNumberFormat,
  ZodObject: () => ZodObject,
  ZodOptional: () => ZodOptional,
  ZodPipe: () => ZodPipe,
  ZodPrefault: () => ZodPrefault,
  ZodPreprocess: () => ZodPreprocess,
  ZodPromise: () => ZodPromise,
  ZodReadonly: () => ZodReadonly,
  ZodRecord: () => ZodRecord,
  ZodSet: () => ZodSet,
  ZodString: () => ZodString,
  ZodStringFormat: () => ZodStringFormat,
  ZodSuccess: () => ZodSuccess,
  ZodSymbol: () => ZodSymbol,
  ZodTemplateLiteral: () => ZodTemplateLiteral,
  ZodTransform: () => ZodTransform,
  ZodTuple: () => ZodTuple,
  ZodType: () => ZodType,
  ZodULID: () => ZodULID,
  ZodURL: () => ZodURL,
  ZodUUID: () => ZodUUID,
  ZodUndefined: () => ZodUndefined,
  ZodUnion: () => ZodUnion,
  ZodUnknown: () => ZodUnknown,
  ZodVoid: () => ZodVoid,
  ZodXID: () => ZodXID,
  ZodXor: () => ZodXor,
  _ZodString: () => _ZodString,
  _default: () => _default2,
  _function: () => _function,
  any: () => any,
  array: () => array,
  base64: () => base642,
  base64url: () => base64url2,
  bigint: () => bigint2,
  boolean: () => boolean2,
  catch: () => _catch2,
  check: () => check,
  cidrv4: () => cidrv42,
  cidrv6: () => cidrv62,
  codec: () => codec,
  cuid: () => cuid3,
  cuid2: () => cuid22,
  custom: () => custom,
  date: () => date3,
  describe: () => describe2,
  discriminatedUnion: () => discriminatedUnion,
  e164: () => e1642,
  email: () => email2,
  emoji: () => emoji2,
  enum: () => _enum2,
  exactOptional: () => exactOptional,
  file: () => file,
  float32: () => float32,
  float64: () => float64,
  function: () => _function,
  guid: () => guid2,
  hash: () => hash,
  hex: () => hex2,
  hostname: () => hostname2,
  httpUrl: () => httpUrl,
  instanceof: () => _instanceof,
  int: () => int,
  int32: () => int32,
  int64: () => int64,
  intersection: () => intersection,
  invertCodec: () => invertCodec,
  ipv4: () => ipv42,
  ipv6: () => ipv62,
  json: () => json,
  jwt: () => jwt,
  keyof: () => keyof,
  ksuid: () => ksuid2,
  lazy: () => lazy,
  literal: () => literal,
  looseObject: () => looseObject,
  looseRecord: () => looseRecord,
  mac: () => mac2,
  map: () => map,
  meta: () => meta2,
  nan: () => nan,
  nanoid: () => nanoid2,
  nativeEnum: () => nativeEnum,
  never: () => never,
  nonoptional: () => nonoptional,
  null: () => _null3,
  nullable: () => nullable,
  nullish: () => nullish2,
  number: () => number2,
  object: () => object,
  optional: () => optional,
  partialRecord: () => partialRecord,
  pipe: () => pipe,
  prefault: () => prefault,
  preprocess: () => preprocess,
  promise: () => promise,
  readonly: () => readonly,
  record: () => record,
  refine: () => refine,
  set: () => set,
  strictObject: () => strictObject,
  string: () => string2,
  stringFormat: () => stringFormat,
  stringbool: () => stringbool,
  success: () => success,
  superRefine: () => superRefine,
  symbol: () => symbol,
  templateLiteral: () => templateLiteral,
  transform: () => transform,
  tuple: () => tuple,
  uint32: () => uint32,
  uint64: () => uint64,
  ulid: () => ulid2,
  undefined: () => _undefined3,
  union: () => union,
  unknown: () => unknown,
  url: () => url,
  uuid: () => uuid2,
  uuidv4: () => uuidv4,
  uuidv6: () => uuidv6,
  uuidv7: () => uuidv7,
  void: () => _void2,
  xid: () => xid2,
  xor: () => xor
});

// node_modules/zod/v4/classic/checks.js
var checks_exports2 = {};
__export(checks_exports2, {
  endsWith: () => _endsWith,
  gt: () => _gt,
  gte: () => _gte,
  includes: () => _includes,
  length: () => _length,
  lowercase: () => _lowercase,
  lt: () => _lt,
  lte: () => _lte,
  maxLength: () => _maxLength,
  maxSize: () => _maxSize,
  mime: () => _mime,
  minLength: () => _minLength,
  minSize: () => _minSize,
  multipleOf: () => _multipleOf,
  negative: () => _negative,
  nonnegative: () => _nonnegative,
  nonpositive: () => _nonpositive,
  normalize: () => _normalize,
  overwrite: () => _overwrite,
  positive: () => _positive,
  property: () => _property,
  regex: () => _regex,
  size: () => _size,
  slugify: () => _slugify,
  startsWith: () => _startsWith,
  toLowerCase: () => _toLowerCase,
  toUpperCase: () => _toUpperCase,
  trim: () => _trim,
  uppercase: () => _uppercase
});

// node_modules/zod/v4/classic/iso.js
var iso_exports = {};
__export(iso_exports, {
  ZodISODate: () => ZodISODate,
  ZodISODateTime: () => ZodISODateTime,
  ZodISODuration: () => ZodISODuration,
  ZodISOTime: () => ZodISOTime,
  date: () => date2,
  datetime: () => datetime2,
  duration: () => duration2,
  time: () => time2
});
var ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function datetime2(params) {
  return _isoDateTime(ZodISODateTime, params);
}
var ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function date2(params) {
  return _isoDate(ZodISODate, params);
}
var ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function time2(params) {
  return _isoTime(ZodISOTime, params);
}
var ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function duration2(params) {
  return _isoDuration(ZodISODuration, params);
}

// node_modules/zod/v4/classic/errors.js
var initializer2 = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  Object.defineProperties(inst, {
    format: {
      value: (mapper) => formatError(inst, mapper)
      // enumerable: false,
    },
    flatten: {
      value: (mapper) => flattenError(inst, mapper)
      // enumerable: false,
    },
    addIssue: {
      value: (issue2) => {
        inst.issues.push(issue2);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
      // enumerable: false,
    },
    addIssues: {
      value: (issues2) => {
        inst.issues.push(...issues2);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
      // enumerable: false,
    },
    isEmpty: {
      get() {
        return inst.issues.length === 0;
      }
      // enumerable: false,
    }
  });
};
var ZodError = /* @__PURE__ */ $constructor("ZodError", initializer2);
var ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer2, {
  Parent: Error
});

// node_modules/zod/v4/classic/parse.js
var parse2 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync2 = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse2 = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync2 = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode2 = /* @__PURE__ */ _encode(ZodRealError);
var decode2 = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync2 = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync2 = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode2 = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode2 = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync2 = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync2 = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);

// node_modules/zod/v4/classic/schemas.js
var _installedGroups = /* @__PURE__ */ new WeakMap();
function _installLazyMethods(inst, group, methods) {
  const proto = Object.getPrototypeOf(inst);
  let installed = _installedGroups.get(proto);
  if (!installed) {
    installed = /* @__PURE__ */ new Set();
    _installedGroups.set(proto, installed);
  }
  if (installed.has(group))
    return;
  installed.add(group);
  for (const key in methods) {
    const fn = methods[key];
    Object.defineProperty(proto, key, {
      configurable: true,
      enumerable: false,
      get() {
        const bound = fn.bind(this);
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: bound
        });
        return bound;
      },
      set(v) {
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: v
        });
      }
    });
  }
}
var ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  $ZodType.init(inst, def);
  Object.assign(inst["~standard"], {
    jsonSchema: {
      input: createStandardJSONSchemaMethod(inst, "input"),
      output: createStandardJSONSchemaMethod(inst, "output")
    }
  });
  inst.toJSONSchema = createToJSONSchemaMethod(inst, {});
  inst.def = def;
  inst.type = def.type;
  Object.defineProperty(inst, "_def", { value: def });
  inst.parse = (data, params) => parse2(inst, data, params, { callee: inst.parse });
  inst.safeParse = (data, params) => safeParse2(inst, data, params);
  inst.parseAsync = async (data, params) => parseAsync2(inst, data, params, { callee: inst.parseAsync });
  inst.safeParseAsync = async (data, params) => safeParseAsync2(inst, data, params);
  inst.spa = inst.safeParseAsync;
  inst.encode = (data, params) => encode2(inst, data, params);
  inst.decode = (data, params) => decode2(inst, data, params);
  inst.encodeAsync = async (data, params) => encodeAsync2(inst, data, params);
  inst.decodeAsync = async (data, params) => decodeAsync2(inst, data, params);
  inst.safeEncode = (data, params) => safeEncode2(inst, data, params);
  inst.safeDecode = (data, params) => safeDecode2(inst, data, params);
  inst.safeEncodeAsync = async (data, params) => safeEncodeAsync2(inst, data, params);
  inst.safeDecodeAsync = async (data, params) => safeDecodeAsync2(inst, data, params);
  _installLazyMethods(inst, "ZodType", {
    check(...chks) {
      const def2 = this.def;
      return this.clone(util_exports.mergeDefs(def2, {
        checks: [
          ...def2.checks ?? [],
          ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
        ]
      }), { parent: true });
    },
    with(...chks) {
      return this.check(...chks);
    },
    clone(def2, params) {
      return clone(this, def2, params);
    },
    brand() {
      return this;
    },
    register(reg, meta3) {
      reg.add(this, meta3);
      return this;
    },
    refine(check2, params) {
      return this.check(refine(check2, params));
    },
    superRefine(refinement, params) {
      return this.check(superRefine(refinement, params));
    },
    overwrite(fn) {
      return this.check(_overwrite(fn));
    },
    optional() {
      return optional(this);
    },
    exactOptional() {
      return exactOptional(this);
    },
    nullable() {
      return nullable(this);
    },
    nullish() {
      return optional(nullable(this));
    },
    nonoptional(params) {
      return nonoptional(this, params);
    },
    array() {
      return array(this);
    },
    or(arg) {
      return union([this, arg]);
    },
    and(arg) {
      return intersection(this, arg);
    },
    transform(tx) {
      return pipe(this, transform(tx));
    },
    default(d) {
      return _default2(this, d);
    },
    prefault(d) {
      return prefault(this, d);
    },
    catch(params) {
      return _catch2(this, params);
    },
    pipe(target) {
      return pipe(this, target);
    },
    readonly() {
      return readonly(this);
    },
    describe(description) {
      const cl = this.clone();
      globalRegistry.add(cl, { description });
      return cl;
    },
    meta(...args) {
      if (args.length === 0)
        return globalRegistry.get(this);
      const cl = this.clone();
      globalRegistry.add(cl, args[0]);
      return cl;
    },
    isOptional() {
      return this.safeParse(void 0).success;
    },
    isNullable() {
      return this.safeParse(null).success;
    },
    apply(fn) {
      return fn(this);
    }
  });
  Object.defineProperty(inst, "description", {
    get() {
      return globalRegistry.get(inst)?.description;
    },
    configurable: true
  });
  return inst;
});
var _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => stringProcessor(inst, ctx, json2, params);
  const bag = inst._zod.bag;
  inst.format = bag.format ?? null;
  inst.minLength = bag.minimum ?? null;
  inst.maxLength = bag.maximum ?? null;
  _installLazyMethods(inst, "_ZodString", {
    regex(...args) {
      return this.check(_regex(...args));
    },
    includes(...args) {
      return this.check(_includes(...args));
    },
    startsWith(...args) {
      return this.check(_startsWith(...args));
    },
    endsWith(...args) {
      return this.check(_endsWith(...args));
    },
    min(...args) {
      return this.check(_minLength(...args));
    },
    max(...args) {
      return this.check(_maxLength(...args));
    },
    length(...args) {
      return this.check(_length(...args));
    },
    nonempty(...args) {
      return this.check(_minLength(1, ...args));
    },
    lowercase(params) {
      return this.check(_lowercase(params));
    },
    uppercase(params) {
      return this.check(_uppercase(params));
    },
    trim() {
      return this.check(_trim());
    },
    normalize(...args) {
      return this.check(_normalize(...args));
    },
    toLowerCase() {
      return this.check(_toLowerCase());
    },
    toUpperCase() {
      return this.check(_toUpperCase());
    },
    slugify() {
      return this.check(_slugify());
    }
  });
});
var ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
  inst.email = (params) => inst.check(_email(ZodEmail, params));
  inst.url = (params) => inst.check(_url(ZodURL, params));
  inst.jwt = (params) => inst.check(_jwt(ZodJWT, params));
  inst.emoji = (params) => inst.check(_emoji2(ZodEmoji, params));
  inst.guid = (params) => inst.check(_guid(ZodGUID, params));
  inst.uuid = (params) => inst.check(_uuid(ZodUUID, params));
  inst.uuidv4 = (params) => inst.check(_uuidv4(ZodUUID, params));
  inst.uuidv6 = (params) => inst.check(_uuidv6(ZodUUID, params));
  inst.uuidv7 = (params) => inst.check(_uuidv7(ZodUUID, params));
  inst.nanoid = (params) => inst.check(_nanoid(ZodNanoID, params));
  inst.guid = (params) => inst.check(_guid(ZodGUID, params));
  inst.cuid = (params) => inst.check(_cuid(ZodCUID, params));
  inst.cuid2 = (params) => inst.check(_cuid2(ZodCUID2, params));
  inst.ulid = (params) => inst.check(_ulid(ZodULID, params));
  inst.base64 = (params) => inst.check(_base64(ZodBase64, params));
  inst.base64url = (params) => inst.check(_base64url(ZodBase64URL, params));
  inst.xid = (params) => inst.check(_xid(ZodXID, params));
  inst.ksuid = (params) => inst.check(_ksuid(ZodKSUID, params));
  inst.ipv4 = (params) => inst.check(_ipv4(ZodIPv4, params));
  inst.ipv6 = (params) => inst.check(_ipv6(ZodIPv6, params));
  inst.cidrv4 = (params) => inst.check(_cidrv4(ZodCIDRv4, params));
  inst.cidrv6 = (params) => inst.check(_cidrv6(ZodCIDRv6, params));
  inst.e164 = (params) => inst.check(_e164(ZodE164, params));
  inst.datetime = (params) => inst.check(datetime2(params));
  inst.date = (params) => inst.check(date2(params));
  inst.time = (params) => inst.check(time2(params));
  inst.duration = (params) => inst.check(duration2(params));
});
function string2(params) {
  return _string(ZodString, params);
}
var ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
var ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function email2(params) {
  return _email(ZodEmail, params);
}
var ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function guid2(params) {
  return _guid(ZodGUID, params);
}
var ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function uuid2(params) {
  return _uuid(ZodUUID, params);
}
function uuidv4(params) {
  return _uuidv4(ZodUUID, params);
}
function uuidv6(params) {
  return _uuidv6(ZodUUID, params);
}
function uuidv7(params) {
  return _uuidv7(ZodUUID, params);
}
var ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function url(params) {
  return _url(ZodURL, params);
}
function httpUrl(params) {
  return _url(ZodURL, {
    protocol: regexes_exports.httpProtocol,
    hostname: regexes_exports.domain,
    ...util_exports.normalizeParams(params)
  });
}
var ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function emoji2(params) {
  return _emoji2(ZodEmoji, params);
}
var ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function nanoid2(params) {
  return _nanoid(ZodNanoID, params);
}
var ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function cuid3(params) {
  return _cuid(ZodCUID, params);
}
var ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function cuid22(params) {
  return _cuid2(ZodCUID2, params);
}
var ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function ulid2(params) {
  return _ulid(ZodULID, params);
}
var ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function xid2(params) {
  return _xid(ZodXID, params);
}
var ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function ksuid2(params) {
  return _ksuid(ZodKSUID, params);
}
var ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function ipv42(params) {
  return _ipv4(ZodIPv4, params);
}
var ZodMAC = /* @__PURE__ */ $constructor("ZodMAC", (inst, def) => {
  $ZodMAC.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function mac2(params) {
  return _mac(ZodMAC, params);
}
var ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function ipv62(params) {
  return _ipv6(ZodIPv6, params);
}
var ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function cidrv42(params) {
  return _cidrv4(ZodCIDRv4, params);
}
var ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function cidrv62(params) {
  return _cidrv6(ZodCIDRv6, params);
}
var ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function base642(params) {
  return _base64(ZodBase64, params);
}
var ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function base64url2(params) {
  return _base64url(ZodBase64URL, params);
}
var ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function e1642(params) {
  return _e164(ZodE164, params);
}
var ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function jwt(params) {
  return _jwt(ZodJWT, params);
}
var ZodCustomStringFormat = /* @__PURE__ */ $constructor("ZodCustomStringFormat", (inst, def) => {
  $ZodCustomStringFormat.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function stringFormat(format, fnOrRegex, _params = {}) {
  return _stringFormat(ZodCustomStringFormat, format, fnOrRegex, _params);
}
function hostname2(_params) {
  return _stringFormat(ZodCustomStringFormat, "hostname", regexes_exports.hostname, _params);
}
function hex2(_params) {
  return _stringFormat(ZodCustomStringFormat, "hex", regexes_exports.hex, _params);
}
function hash(alg, params) {
  const enc = params?.enc ?? "hex";
  const format = `${alg}_${enc}`;
  const regex = regexes_exports[format];
  if (!regex)
    throw new Error(`Unrecognized hash format: ${format}`);
  return _stringFormat(ZodCustomStringFormat, format, regex, params);
}
var ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => numberProcessor(inst, ctx, json2, params);
  _installLazyMethods(inst, "ZodNumber", {
    gt(value, params) {
      return this.check(_gt(value, params));
    },
    gte(value, params) {
      return this.check(_gte(value, params));
    },
    min(value, params) {
      return this.check(_gte(value, params));
    },
    lt(value, params) {
      return this.check(_lt(value, params));
    },
    lte(value, params) {
      return this.check(_lte(value, params));
    },
    max(value, params) {
      return this.check(_lte(value, params));
    },
    int(params) {
      return this.check(int(params));
    },
    safe(params) {
      return this.check(int(params));
    },
    positive(params) {
      return this.check(_gt(0, params));
    },
    nonnegative(params) {
      return this.check(_gte(0, params));
    },
    negative(params) {
      return this.check(_lt(0, params));
    },
    nonpositive(params) {
      return this.check(_lte(0, params));
    },
    multipleOf(value, params) {
      return this.check(_multipleOf(value, params));
    },
    step(value, params) {
      return this.check(_multipleOf(value, params));
    },
    finite() {
      return this;
    }
  });
  const bag = inst._zod.bag;
  inst.minValue = Math.max(bag.minimum ?? Number.NEGATIVE_INFINITY, bag.exclusiveMinimum ?? Number.NEGATIVE_INFINITY) ?? null;
  inst.maxValue = Math.min(bag.maximum ?? Number.POSITIVE_INFINITY, bag.exclusiveMaximum ?? Number.POSITIVE_INFINITY) ?? null;
  inst.isInt = (bag.format ?? "").includes("int") || Number.isSafeInteger(bag.multipleOf ?? 0.5);
  inst.isFinite = true;
  inst.format = bag.format ?? null;
});
function number2(params) {
  return _number(ZodNumber, params);
}
var ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return _int(ZodNumberFormat, params);
}
function float32(params) {
  return _float32(ZodNumberFormat, params);
}
function float64(params) {
  return _float64(ZodNumberFormat, params);
}
function int32(params) {
  return _int32(ZodNumberFormat, params);
}
function uint32(params) {
  return _uint32(ZodNumberFormat, params);
}
var ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => booleanProcessor(inst, ctx, json2, params);
});
function boolean2(params) {
  return _boolean(ZodBoolean, params);
}
var ZodBigInt = /* @__PURE__ */ $constructor("ZodBigInt", (inst, def) => {
  $ZodBigInt.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => bigintProcessor(inst, ctx, json2, params);
  inst.gte = (value, params) => inst.check(_gte(value, params));
  inst.min = (value, params) => inst.check(_gte(value, params));
  inst.gt = (value, params) => inst.check(_gt(value, params));
  inst.gte = (value, params) => inst.check(_gte(value, params));
  inst.min = (value, params) => inst.check(_gte(value, params));
  inst.lt = (value, params) => inst.check(_lt(value, params));
  inst.lte = (value, params) => inst.check(_lte(value, params));
  inst.max = (value, params) => inst.check(_lte(value, params));
  inst.positive = (params) => inst.check(_gt(BigInt(0), params));
  inst.negative = (params) => inst.check(_lt(BigInt(0), params));
  inst.nonpositive = (params) => inst.check(_lte(BigInt(0), params));
  inst.nonnegative = (params) => inst.check(_gte(BigInt(0), params));
  inst.multipleOf = (value, params) => inst.check(_multipleOf(value, params));
  const bag = inst._zod.bag;
  inst.minValue = bag.minimum ?? null;
  inst.maxValue = bag.maximum ?? null;
  inst.format = bag.format ?? null;
});
function bigint2(params) {
  return _bigint(ZodBigInt, params);
}
var ZodBigIntFormat = /* @__PURE__ */ $constructor("ZodBigIntFormat", (inst, def) => {
  $ZodBigIntFormat.init(inst, def);
  ZodBigInt.init(inst, def);
});
function int64(params) {
  return _int64(ZodBigIntFormat, params);
}
function uint64(params) {
  return _uint64(ZodBigIntFormat, params);
}
var ZodSymbol = /* @__PURE__ */ $constructor("ZodSymbol", (inst, def) => {
  $ZodSymbol.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => symbolProcessor(inst, ctx, json2, params);
});
function symbol(params) {
  return _symbol(ZodSymbol, params);
}
var ZodUndefined = /* @__PURE__ */ $constructor("ZodUndefined", (inst, def) => {
  $ZodUndefined.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => undefinedProcessor(inst, ctx, json2, params);
});
function _undefined3(params) {
  return _undefined2(ZodUndefined, params);
}
var ZodNull = /* @__PURE__ */ $constructor("ZodNull", (inst, def) => {
  $ZodNull.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => nullProcessor(inst, ctx, json2, params);
});
function _null3(params) {
  return _null2(ZodNull, params);
}
var ZodAny = /* @__PURE__ */ $constructor("ZodAny", (inst, def) => {
  $ZodAny.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => anyProcessor(inst, ctx, json2, params);
});
function any() {
  return _any(ZodAny);
}
var ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => unknownProcessor(inst, ctx, json2, params);
});
function unknown() {
  return _unknown(ZodUnknown);
}
var ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => neverProcessor(inst, ctx, json2, params);
});
function never(params) {
  return _never(ZodNever, params);
}
var ZodVoid = /* @__PURE__ */ $constructor("ZodVoid", (inst, def) => {
  $ZodVoid.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => voidProcessor(inst, ctx, json2, params);
});
function _void2(params) {
  return _void(ZodVoid, params);
}
var ZodDate = /* @__PURE__ */ $constructor("ZodDate", (inst, def) => {
  $ZodDate.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => dateProcessor(inst, ctx, json2, params);
  inst.min = (value, params) => inst.check(_gte(value, params));
  inst.max = (value, params) => inst.check(_lte(value, params));
  const c = inst._zod.bag;
  inst.minDate = c.minimum ? new Date(c.minimum) : null;
  inst.maxDate = c.maximum ? new Date(c.maximum) : null;
});
function date3(params) {
  return _date(ZodDate, params);
}
var ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => arrayProcessor(inst, ctx, json2, params);
  inst.element = def.element;
  _installLazyMethods(inst, "ZodArray", {
    min(n, params) {
      return this.check(_minLength(n, params));
    },
    nonempty(params) {
      return this.check(_minLength(1, params));
    },
    max(n, params) {
      return this.check(_maxLength(n, params));
    },
    length(n, params) {
      return this.check(_length(n, params));
    },
    unwrap() {
      return this.element;
    }
  });
});
function array(element, params) {
  return _array(ZodArray, element, params);
}
function keyof(schema) {
  const shape = schema._zod.def.shape;
  return _enum2(Object.keys(shape));
}
var ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => objectProcessor(inst, ctx, json2, params);
  util_exports.defineLazy(inst, "shape", () => {
    return def.shape;
  });
  _installLazyMethods(inst, "ZodObject", {
    keyof() {
      return _enum2(Object.keys(this._zod.def.shape));
    },
    catchall(catchall) {
      return this.clone({ ...this._zod.def, catchall });
    },
    passthrough() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    loose() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    strict() {
      return this.clone({ ...this._zod.def, catchall: never() });
    },
    strip() {
      return this.clone({ ...this._zod.def, catchall: void 0 });
    },
    extend(incoming) {
      return util_exports.extend(this, incoming);
    },
    safeExtend(incoming) {
      return util_exports.safeExtend(this, incoming);
    },
    merge(other) {
      return util_exports.merge(this, other);
    },
    pick(mask) {
      return util_exports.pick(this, mask);
    },
    omit(mask) {
      return util_exports.omit(this, mask);
    },
    partial(...args) {
      return util_exports.partial(ZodOptional, this, args[0]);
    },
    required(...args) {
      return util_exports.required(ZodNonOptional, this, args[0]);
    }
  });
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...util_exports.normalizeParams(params)
  };
  return new ZodObject(def);
}
function strictObject(shape, params) {
  return new ZodObject({
    type: "object",
    shape,
    catchall: never(),
    ...util_exports.normalizeParams(params)
  });
}
function looseObject(shape, params) {
  return new ZodObject({
    type: "object",
    shape,
    catchall: unknown(),
    ...util_exports.normalizeParams(params)
  });
}
var ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => unionProcessor(inst, ctx, json2, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...util_exports.normalizeParams(params)
  });
}
var ZodXor = /* @__PURE__ */ $constructor("ZodXor", (inst, def) => {
  ZodUnion.init(inst, def);
  $ZodXor.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => unionProcessor(inst, ctx, json2, params);
  inst.options = def.options;
});
function xor(options, params) {
  return new ZodXor({
    type: "union",
    options,
    inclusive: false,
    ...util_exports.normalizeParams(params)
  });
}
var ZodDiscriminatedUnion = /* @__PURE__ */ $constructor("ZodDiscriminatedUnion", (inst, def) => {
  ZodUnion.init(inst, def);
  $ZodDiscriminatedUnion.init(inst, def);
});
function discriminatedUnion(discriminator, options, params) {
  return new ZodDiscriminatedUnion({
    type: "union",
    options,
    discriminator,
    ...util_exports.normalizeParams(params)
  });
}
var ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => intersectionProcessor(inst, ctx, json2, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
var ZodTuple = /* @__PURE__ */ $constructor("ZodTuple", (inst, def) => {
  $ZodTuple.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => tupleProcessor(inst, ctx, json2, params);
  inst.rest = (rest) => inst.clone({
    ...inst._zod.def,
    rest
  });
});
function tuple(items, _paramsOrRest, _params) {
  const hasRest = _paramsOrRest instanceof $ZodType;
  const params = hasRest ? _params : _paramsOrRest;
  const rest = hasRest ? _paramsOrRest : null;
  return new ZodTuple({
    type: "tuple",
    items,
    rest,
    ...util_exports.normalizeParams(params)
  });
}
var ZodRecord = /* @__PURE__ */ $constructor("ZodRecord", (inst, def) => {
  $ZodRecord.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => recordProcessor(inst, ctx, json2, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
  if (!valueType || !valueType._zod) {
    return new ZodRecord({
      type: "record",
      keyType: string2(),
      valueType: keyType,
      ...util_exports.normalizeParams(valueType)
    });
  }
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...util_exports.normalizeParams(params)
  });
}
function partialRecord(keyType, valueType, params) {
  const k = clone(keyType);
  k._zod.values = void 0;
  return new ZodRecord({
    type: "record",
    keyType: k,
    valueType,
    ...util_exports.normalizeParams(params)
  });
}
function looseRecord(keyType, valueType, params) {
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    mode: "loose",
    ...util_exports.normalizeParams(params)
  });
}
var ZodMap = /* @__PURE__ */ $constructor("ZodMap", (inst, def) => {
  $ZodMap.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => mapProcessor(inst, ctx, json2, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
  inst.min = (...args) => inst.check(_minSize(...args));
  inst.nonempty = (params) => inst.check(_minSize(1, params));
  inst.max = (...args) => inst.check(_maxSize(...args));
  inst.size = (...args) => inst.check(_size(...args));
});
function map(keyType, valueType, params) {
  return new ZodMap({
    type: "map",
    keyType,
    valueType,
    ...util_exports.normalizeParams(params)
  });
}
var ZodSet = /* @__PURE__ */ $constructor("ZodSet", (inst, def) => {
  $ZodSet.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => setProcessor(inst, ctx, json2, params);
  inst.min = (...args) => inst.check(_minSize(...args));
  inst.nonempty = (params) => inst.check(_minSize(1, params));
  inst.max = (...args) => inst.check(_maxSize(...args));
  inst.size = (...args) => inst.check(_size(...args));
});
function set(valueType, params) {
  return new ZodSet({
    type: "set",
    valueType,
    ...util_exports.normalizeParams(params)
  });
}
var ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => enumProcessor(inst, ctx, json2, params);
  inst.enum = def.entries;
  inst.options = Object.values(def.entries);
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...util_exports.normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...util_exports.normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum2(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...util_exports.normalizeParams(params)
  });
}
function nativeEnum(entries, params) {
  return new ZodEnum({
    type: "enum",
    entries,
    ...util_exports.normalizeParams(params)
  });
}
var ZodLiteral = /* @__PURE__ */ $constructor("ZodLiteral", (inst, def) => {
  $ZodLiteral.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => literalProcessor(inst, ctx, json2, params);
  inst.values = new Set(def.values);
  Object.defineProperty(inst, "value", {
    get() {
      if (def.values.length > 1) {
        throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
      }
      return def.values[0];
    }
  });
});
function literal(value, params) {
  return new ZodLiteral({
    type: "literal",
    values: Array.isArray(value) ? value : [value],
    ...util_exports.normalizeParams(params)
  });
}
var ZodFile = /* @__PURE__ */ $constructor("ZodFile", (inst, def) => {
  $ZodFile.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => fileProcessor(inst, ctx, json2, params);
  inst.min = (size, params) => inst.check(_minSize(size, params));
  inst.max = (size, params) => inst.check(_maxSize(size, params));
  inst.mime = (types, params) => inst.check(_mime(Array.isArray(types) ? types : [types], params));
});
function file(params) {
  return _file(ZodFile, params);
}
var ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => transformProcessor(inst, ctx, json2, params);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(util_exports.issue(issue2, payload.value, def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(util_exports.issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output2) => {
        payload.value = output2;
        payload.fallback = true;
        return payload;
      });
    }
    payload.value = output;
    payload.fallback = true;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
var ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => optionalProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
var ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => optionalProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
var ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => nullableProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
function nullish2(innerType) {
  return optional(nullable(innerType));
}
var ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => defaultProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default2(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : util_exports.shallowClone(defaultValue);
    }
  });
}
var ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => prefaultProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : util_exports.shallowClone(defaultValue);
    }
  });
}
var ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => nonoptionalProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...util_exports.normalizeParams(params)
  });
}
var ZodSuccess = /* @__PURE__ */ $constructor("ZodSuccess", (inst, def) => {
  $ZodSuccess.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => successProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function success(innerType) {
  return new ZodSuccess({
    type: "success",
    innerType
  });
}
var ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => catchProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch2(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : () => catchValue
  });
}
var ZodNaN = /* @__PURE__ */ $constructor("ZodNaN", (inst, def) => {
  $ZodNaN.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => nanProcessor(inst, ctx, json2, params);
});
function nan(params) {
  return _nan(ZodNaN, params);
}
var ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => pipeProcessor(inst, ctx, json2, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
    // ...util.normalizeParams(params),
  });
}
var ZodCodec = /* @__PURE__ */ $constructor("ZodCodec", (inst, def) => {
  ZodPipe.init(inst, def);
  $ZodCodec.init(inst, def);
});
function codec(in_, out, params) {
  return new ZodCodec({
    type: "pipe",
    in: in_,
    out,
    transform: params.decode,
    reverseTransform: params.encode
  });
}
function invertCodec(codec2) {
  const def = codec2._zod.def;
  return new ZodCodec({
    type: "pipe",
    in: def.out,
    out: def.in,
    transform: def.reverseTransform,
    reverseTransform: def.transform
  });
}
var ZodPreprocess = /* @__PURE__ */ $constructor("ZodPreprocess", (inst, def) => {
  ZodPipe.init(inst, def);
  $ZodPreprocess.init(inst, def);
});
var ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => readonlyProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
var ZodTemplateLiteral = /* @__PURE__ */ $constructor("ZodTemplateLiteral", (inst, def) => {
  $ZodTemplateLiteral.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => templateLiteralProcessor(inst, ctx, json2, params);
});
function templateLiteral(parts, params) {
  return new ZodTemplateLiteral({
    type: "template_literal",
    parts,
    ...util_exports.normalizeParams(params)
  });
}
var ZodLazy = /* @__PURE__ */ $constructor("ZodLazy", (inst, def) => {
  $ZodLazy.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => lazyProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.getter();
});
function lazy(getter) {
  return new ZodLazy({
    type: "lazy",
    getter
  });
}
var ZodPromise = /* @__PURE__ */ $constructor("ZodPromise", (inst, def) => {
  $ZodPromise.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => promiseProcessor(inst, ctx, json2, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function promise(innerType) {
  return new ZodPromise({
    type: "promise",
    innerType
  });
}
var ZodFunction = /* @__PURE__ */ $constructor("ZodFunction", (inst, def) => {
  $ZodFunction.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => functionProcessor(inst, ctx, json2, params);
});
function _function(params) {
  return new ZodFunction({
    type: "function",
    input: Array.isArray(params?.input) ? tuple(params?.input) : params?.input ?? array(unknown()),
    output: params?.output ?? unknown()
  });
}
var ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json2, params) => customProcessor(inst, ctx, json2, params);
});
function check(fn) {
  const ch = new $ZodCheck({
    check: "custom"
    // ...util.normalizeParams(params),
  });
  ch._zod.check = fn;
  return ch;
}
function custom(fn, _params) {
  return _custom(ZodCustom, fn ?? (() => true), _params);
}
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
}
var describe2 = describe;
var meta2 = meta;
function _instanceof(cls, params = {}) {
  const inst = new ZodCustom({
    type: "custom",
    check: "custom",
    fn: (data) => data instanceof cls,
    abort: true,
    ...util_exports.normalizeParams(params)
  });
  inst._zod.bag.Class = cls;
  inst._zod.check = (payload) => {
    if (!(payload.value instanceof cls)) {
      payload.issues.push({
        code: "invalid_type",
        expected: cls.name,
        input: payload.value,
        inst,
        path: [...inst._zod.def.path ?? []]
      });
    }
  };
  return inst;
}
var stringbool = (...args) => _stringbool({
  Codec: ZodCodec,
  Boolean: ZodBoolean,
  String: ZodString
}, ...args);
function json(params) {
  const jsonSchema = lazy(() => {
    return union([string2(params), number2(), boolean2(), _null3(), array(jsonSchema), record(string2(), jsonSchema)]);
  });
  return jsonSchema;
}
function preprocess(fn, schema) {
  return new ZodPreprocess({
    type: "pipe",
    in: transform(fn),
    out: schema
  });
}

// node_modules/zod/v4/classic/compat.js
var ZodIssueCode = {
  invalid_type: "invalid_type",
  too_big: "too_big",
  too_small: "too_small",
  invalid_format: "invalid_format",
  not_multiple_of: "not_multiple_of",
  unrecognized_keys: "unrecognized_keys",
  invalid_union: "invalid_union",
  invalid_key: "invalid_key",
  invalid_element: "invalid_element",
  invalid_value: "invalid_value",
  custom: "custom"
};
function setErrorMap(map2) {
  config({
    customError: map2
  });
}
function getErrorMap() {
  return config().customError;
}
var ZodFirstPartyTypeKind;
/* @__PURE__ */ (function(ZodFirstPartyTypeKind2) {
})(ZodFirstPartyTypeKind || (ZodFirstPartyTypeKind = {}));

// node_modules/zod/v4/classic/from-json-schema.js
var z = {
  ...schemas_exports2,
  ...checks_exports2,
  iso: iso_exports
};
var RECOGNIZED_KEYS = /* @__PURE__ */ new Set([
  // Schema identification
  "$schema",
  "$ref",
  "$defs",
  "definitions",
  // Core schema keywords
  "$id",
  "id",
  "$comment",
  "$anchor",
  "$vocabulary",
  "$dynamicRef",
  "$dynamicAnchor",
  // Type
  "type",
  "enum",
  "const",
  // Composition
  "anyOf",
  "oneOf",
  "allOf",
  "not",
  // Object
  "properties",
  "required",
  "additionalProperties",
  "patternProperties",
  "propertyNames",
  "minProperties",
  "maxProperties",
  // Array
  "items",
  "prefixItems",
  "additionalItems",
  "minItems",
  "maxItems",
  "uniqueItems",
  "contains",
  "minContains",
  "maxContains",
  // String
  "minLength",
  "maxLength",
  "pattern",
  "format",
  // Number
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  // Already handled metadata
  "description",
  "default",
  // Content
  "contentEncoding",
  "contentMediaType",
  "contentSchema",
  // Unsupported (error-throwing)
  "unevaluatedItems",
  "unevaluatedProperties",
  "if",
  "then",
  "else",
  "dependentSchemas",
  "dependentRequired",
  // OpenAPI
  "nullable",
  "readOnly"
]);
function detectVersion(schema, defaultTarget) {
  const $schema = schema.$schema;
  if ($schema === "https://json-schema.org/draft/2020-12/schema") {
    return "draft-2020-12";
  }
  if ($schema === "http://json-schema.org/draft-07/schema#") {
    return "draft-7";
  }
  if ($schema === "http://json-schema.org/draft-04/schema#") {
    return "draft-4";
  }
  return defaultTarget ?? "draft-2020-12";
}
function resolveRef(ref, ctx) {
  if (!ref.startsWith("#")) {
    throw new Error("External $ref is not supported, only local refs (#/...) are allowed");
  }
  const path = ref.slice(1).split("/").filter(Boolean);
  if (path.length === 0) {
    return ctx.rootSchema;
  }
  const defsKey = ctx.version === "draft-2020-12" ? "$defs" : "definitions";
  if (path[0] === defsKey) {
    const key = path[1];
    if (!key || !ctx.defs[key]) {
      throw new Error(`Reference not found: ${ref}`);
    }
    return ctx.defs[key];
  }
  throw new Error(`Reference not found: ${ref}`);
}
function convertBaseSchema(schema, ctx) {
  if (schema.not !== void 0) {
    if (typeof schema.not === "object" && Object.keys(schema.not).length === 0) {
      return z.never();
    }
    throw new Error("not is not supported in Zod (except { not: {} } for never)");
  }
  if (schema.unevaluatedItems !== void 0) {
    throw new Error("unevaluatedItems is not supported");
  }
  if (schema.unevaluatedProperties !== void 0) {
    throw new Error("unevaluatedProperties is not supported");
  }
  if (schema.if !== void 0 || schema.then !== void 0 || schema.else !== void 0) {
    throw new Error("Conditional schemas (if/then/else) are not supported");
  }
  if (schema.dependentSchemas !== void 0 || schema.dependentRequired !== void 0) {
    throw new Error("dependentSchemas and dependentRequired are not supported");
  }
  if (schema.$ref) {
    const refPath = schema.$ref;
    if (ctx.refs.has(refPath)) {
      return ctx.refs.get(refPath);
    }
    if (ctx.processing.has(refPath)) {
      return z.lazy(() => {
        if (!ctx.refs.has(refPath)) {
          throw new Error(`Circular reference not resolved: ${refPath}`);
        }
        return ctx.refs.get(refPath);
      });
    }
    ctx.processing.add(refPath);
    const resolved = resolveRef(refPath, ctx);
    const zodSchema2 = convertSchema(resolved, ctx);
    ctx.refs.set(refPath, zodSchema2);
    ctx.processing.delete(refPath);
    return zodSchema2;
  }
  if (schema.enum !== void 0) {
    const enumValues = schema.enum;
    if (ctx.version === "openapi-3.0" && schema.nullable === true && enumValues.length === 1 && enumValues[0] === null) {
      return z.null();
    }
    if (enumValues.length === 0) {
      return z.never();
    }
    if (enumValues.length === 1) {
      return z.literal(enumValues[0]);
    }
    if (enumValues.every((v) => typeof v === "string")) {
      return z.enum(enumValues);
    }
    const literalSchemas = enumValues.map((v) => z.literal(v));
    if (literalSchemas.length < 2) {
      return literalSchemas[0];
    }
    return z.union([literalSchemas[0], literalSchemas[1], ...literalSchemas.slice(2)]);
  }
  if (schema.const !== void 0) {
    return z.literal(schema.const);
  }
  const type = schema.type;
  if (Array.isArray(type)) {
    const typeSchemas = type.map((t2) => {
      const typeSchema = { ...schema, type: t2 };
      return convertBaseSchema(typeSchema, ctx);
    });
    if (typeSchemas.length === 0) {
      return z.never();
    }
    if (typeSchemas.length === 1) {
      return typeSchemas[0];
    }
    return z.union(typeSchemas);
  }
  if (!type) {
    return z.any();
  }
  let zodSchema;
  switch (type) {
    case "string": {
      let stringSchema = z.string();
      if (schema.format) {
        const format = schema.format;
        if (format === "email") {
          stringSchema = stringSchema.check(z.email());
        } else if (format === "uri" || format === "uri-reference") {
          stringSchema = stringSchema.check(z.url());
        } else if (format === "uuid" || format === "guid") {
          stringSchema = stringSchema.check(z.uuid());
        } else if (format === "date-time") {
          stringSchema = stringSchema.check(z.iso.datetime());
        } else if (format === "date") {
          stringSchema = stringSchema.check(z.iso.date());
        } else if (format === "time") {
          stringSchema = stringSchema.check(z.iso.time());
        } else if (format === "duration") {
          stringSchema = stringSchema.check(z.iso.duration());
        } else if (format === "ipv4") {
          stringSchema = stringSchema.check(z.ipv4());
        } else if (format === "ipv6") {
          stringSchema = stringSchema.check(z.ipv6());
        } else if (format === "mac") {
          stringSchema = stringSchema.check(z.mac());
        } else if (format === "cidr") {
          stringSchema = stringSchema.check(z.cidrv4());
        } else if (format === "cidr-v6") {
          stringSchema = stringSchema.check(z.cidrv6());
        } else if (format === "base64") {
          stringSchema = stringSchema.check(z.base64());
        } else if (format === "base64url") {
          stringSchema = stringSchema.check(z.base64url());
        } else if (format === "e164") {
          stringSchema = stringSchema.check(z.e164());
        } else if (format === "jwt") {
          stringSchema = stringSchema.check(z.jwt());
        } else if (format === "emoji") {
          stringSchema = stringSchema.check(z.emoji());
        } else if (format === "nanoid") {
          stringSchema = stringSchema.check(z.nanoid());
        } else if (format === "cuid") {
          stringSchema = stringSchema.check(z.cuid());
        } else if (format === "cuid2") {
          stringSchema = stringSchema.check(z.cuid2());
        } else if (format === "ulid") {
          stringSchema = stringSchema.check(z.ulid());
        } else if (format === "xid") {
          stringSchema = stringSchema.check(z.xid());
        } else if (format === "ksuid") {
          stringSchema = stringSchema.check(z.ksuid());
        }
      }
      if (typeof schema.minLength === "number") {
        stringSchema = stringSchema.min(schema.minLength);
      }
      if (typeof schema.maxLength === "number") {
        stringSchema = stringSchema.max(schema.maxLength);
      }
      if (schema.pattern) {
        stringSchema = stringSchema.regex(new RegExp(schema.pattern));
      }
      zodSchema = stringSchema;
      break;
    }
    case "number":
    case "integer": {
      let numberSchema = type === "integer" ? z.number().int() : z.number();
      if (typeof schema.minimum === "number") {
        numberSchema = numberSchema.min(schema.minimum);
      }
      if (typeof schema.maximum === "number") {
        numberSchema = numberSchema.max(schema.maximum);
      }
      if (typeof schema.exclusiveMinimum === "number") {
        numberSchema = numberSchema.gt(schema.exclusiveMinimum);
      } else if (schema.exclusiveMinimum === true && typeof schema.minimum === "number") {
        numberSchema = numberSchema.gt(schema.minimum);
      }
      if (typeof schema.exclusiveMaximum === "number") {
        numberSchema = numberSchema.lt(schema.exclusiveMaximum);
      } else if (schema.exclusiveMaximum === true && typeof schema.maximum === "number") {
        numberSchema = numberSchema.lt(schema.maximum);
      }
      if (typeof schema.multipleOf === "number") {
        numberSchema = numberSchema.multipleOf(schema.multipleOf);
      }
      zodSchema = numberSchema;
      break;
    }
    case "boolean": {
      zodSchema = z.boolean();
      break;
    }
    case "null": {
      zodSchema = z.null();
      break;
    }
    case "object": {
      const shape = {};
      const properties = schema.properties || {};
      const requiredSet = new Set(schema.required || []);
      for (const [key, propSchema] of Object.entries(properties)) {
        const propZodSchema = convertSchema(propSchema, ctx);
        shape[key] = requiredSet.has(key) ? propZodSchema : propZodSchema.optional();
      }
      if (schema.propertyNames) {
        const keySchema = convertSchema(schema.propertyNames, ctx);
        const valueSchema = schema.additionalProperties && typeof schema.additionalProperties === "object" ? convertSchema(schema.additionalProperties, ctx) : z.any();
        if (Object.keys(shape).length === 0) {
          zodSchema = z.record(keySchema, valueSchema);
          break;
        }
        const objectSchema2 = z.object(shape).passthrough();
        const recordSchema = z.looseRecord(keySchema, valueSchema);
        zodSchema = z.intersection(objectSchema2, recordSchema);
        break;
      }
      if (schema.patternProperties) {
        const patternProps = schema.patternProperties;
        const patternKeys = Object.keys(patternProps);
        const looseRecords = [];
        for (const pattern of patternKeys) {
          const patternValue = convertSchema(patternProps[pattern], ctx);
          const keySchema = z.string().regex(new RegExp(pattern));
          looseRecords.push(z.looseRecord(keySchema, patternValue));
        }
        const schemasToIntersect = [];
        if (Object.keys(shape).length > 0) {
          schemasToIntersect.push(z.object(shape).passthrough());
        }
        schemasToIntersect.push(...looseRecords);
        if (schemasToIntersect.length === 0) {
          zodSchema = z.object({}).passthrough();
        } else if (schemasToIntersect.length === 1) {
          zodSchema = schemasToIntersect[0];
        } else {
          let result = z.intersection(schemasToIntersect[0], schemasToIntersect[1]);
          for (let i = 2; i < schemasToIntersect.length; i++) {
            result = z.intersection(result, schemasToIntersect[i]);
          }
          zodSchema = result;
        }
        break;
      }
      const objectSchema = z.object(shape);
      if (schema.additionalProperties === false) {
        zodSchema = objectSchema.strict();
      } else if (typeof schema.additionalProperties === "object") {
        zodSchema = objectSchema.catchall(convertSchema(schema.additionalProperties, ctx));
      } else {
        zodSchema = objectSchema.passthrough();
      }
      break;
    }
    case "array": {
      const prefixItems = schema.prefixItems;
      const items = schema.items;
      if (prefixItems && Array.isArray(prefixItems)) {
        const tupleItems = prefixItems.map((item) => convertSchema(item, ctx));
        const rest = items && typeof items === "object" && !Array.isArray(items) ? convertSchema(items, ctx) : void 0;
        if (rest) {
          zodSchema = z.tuple(tupleItems).rest(rest);
        } else {
          zodSchema = z.tuple(tupleItems);
        }
        if (typeof schema.minItems === "number") {
          zodSchema = zodSchema.check(z.minLength(schema.minItems));
        }
        if (typeof schema.maxItems === "number") {
          zodSchema = zodSchema.check(z.maxLength(schema.maxItems));
        }
      } else if (Array.isArray(items)) {
        const tupleItems = items.map((item) => convertSchema(item, ctx));
        const rest = schema.additionalItems && typeof schema.additionalItems === "object" ? convertSchema(schema.additionalItems, ctx) : void 0;
        if (rest) {
          zodSchema = z.tuple(tupleItems).rest(rest);
        } else {
          zodSchema = z.tuple(tupleItems);
        }
        if (typeof schema.minItems === "number") {
          zodSchema = zodSchema.check(z.minLength(schema.minItems));
        }
        if (typeof schema.maxItems === "number") {
          zodSchema = zodSchema.check(z.maxLength(schema.maxItems));
        }
      } else if (items !== void 0) {
        const element = convertSchema(items, ctx);
        let arraySchema = z.array(element);
        if (typeof schema.minItems === "number") {
          arraySchema = arraySchema.min(schema.minItems);
        }
        if (typeof schema.maxItems === "number") {
          arraySchema = arraySchema.max(schema.maxItems);
        }
        zodSchema = arraySchema;
      } else {
        zodSchema = z.array(z.any());
      }
      break;
    }
    default:
      throw new Error(`Unsupported type: ${type}`);
  }
  return zodSchema;
}
function convertSchema(schema, ctx) {
  if (typeof schema === "boolean") {
    return schema ? z.any() : z.never();
  }
  let baseSchema = convertBaseSchema(schema, ctx);
  const hasExplicitType = schema.type || schema.enum !== void 0 || schema.const !== void 0;
  if (schema.anyOf && Array.isArray(schema.anyOf)) {
    const options = schema.anyOf.map((s) => convertSchema(s, ctx));
    const anyOfUnion = z.union(options);
    baseSchema = hasExplicitType ? z.intersection(baseSchema, anyOfUnion) : anyOfUnion;
  }
  if (schema.oneOf && Array.isArray(schema.oneOf)) {
    const options = schema.oneOf.map((s) => convertSchema(s, ctx));
    const oneOfUnion = z.xor(options);
    baseSchema = hasExplicitType ? z.intersection(baseSchema, oneOfUnion) : oneOfUnion;
  }
  if (schema.allOf && Array.isArray(schema.allOf)) {
    if (schema.allOf.length === 0) {
      baseSchema = hasExplicitType ? baseSchema : z.any();
    } else {
      let result = hasExplicitType ? baseSchema : convertSchema(schema.allOf[0], ctx);
      const startIdx = hasExplicitType ? 0 : 1;
      for (let i = startIdx; i < schema.allOf.length; i++) {
        result = z.intersection(result, convertSchema(schema.allOf[i], ctx));
      }
      baseSchema = result;
    }
  }
  if (schema.nullable === true && ctx.version === "openapi-3.0") {
    baseSchema = z.nullable(baseSchema);
  }
  if (schema.readOnly === true) {
    baseSchema = z.readonly(baseSchema);
  }
  if (schema.default !== void 0) {
    baseSchema = baseSchema.default(schema.default);
  }
  const extraMeta = {};
  const coreMetadataKeys = ["$id", "id", "$comment", "$anchor", "$vocabulary", "$dynamicRef", "$dynamicAnchor"];
  for (const key of coreMetadataKeys) {
    if (key in schema) {
      extraMeta[key] = schema[key];
    }
  }
  const contentMetadataKeys = ["contentEncoding", "contentMediaType", "contentSchema"];
  for (const key of contentMetadataKeys) {
    if (key in schema) {
      extraMeta[key] = schema[key];
    }
  }
  for (const key of Object.keys(schema)) {
    if (!RECOGNIZED_KEYS.has(key)) {
      extraMeta[key] = schema[key];
    }
  }
  if (Object.keys(extraMeta).length > 0) {
    ctx.registry.add(baseSchema, extraMeta);
  }
  if (schema.description) {
    baseSchema = baseSchema.describe(schema.description);
  }
  return baseSchema;
}
function fromJSONSchema(schema, params) {
  if (typeof schema === "boolean") {
    return schema ? z.any() : z.never();
  }
  let normalized;
  try {
    normalized = JSON.parse(JSON.stringify(schema));
  } catch {
    throw new Error("fromJSONSchema input is not valid JSON (possibly cyclic); use $defs/$ref for recursive schemas");
  }
  const version2 = detectVersion(normalized, params?.defaultTarget);
  const defs = normalized.$defs || normalized.definitions || {};
  const ctx = {
    version: version2,
    defs,
    refs: /* @__PURE__ */ new Map(),
    processing: /* @__PURE__ */ new Set(),
    rootSchema: normalized,
    registry: params?.registry ?? globalRegistry
  };
  return convertSchema(normalized, ctx);
}

// node_modules/zod/v4/classic/coerce.js
var coerce_exports = {};
__export(coerce_exports, {
  bigint: () => bigint3,
  boolean: () => boolean3,
  date: () => date4,
  number: () => number3,
  string: () => string3
});
function string3(params) {
  return _coercedString(ZodString, params);
}
function number3(params) {
  return _coercedNumber(ZodNumber, params);
}
function boolean3(params) {
  return _coercedBoolean(ZodBoolean, params);
}
function bigint3(params) {
  return _coercedBigint(ZodBigInt, params);
}
function date4(params) {
  return _coercedDate(ZodDate, params);
}

// node_modules/zod/v4/classic/external.js
config(en_default());

// node_modules/@deepseek-ai/dsh-typert-protocol/lib/types/remote-info.js
function createTypertRemoteInfo(spec, zod) {
  return new RemoteInfo(spec, zod);
}
var RemoteInfo = class {
  spec;
  zod;
  index;
  constructor(spec, zod) {
    this.spec = spec;
    this.zod = zod;
  }
  get package() {
    return this.spec.package;
  }
  get descriptors() {
    return this.resolve().descriptors;
  }
  get methods() {
    return this.resolve().methods;
  }
  resolve() {
    if (this.index !== void 0)
      return this.index;
    const zod = this.zod;
    const descriptors = [];
    const methods = /* @__PURE__ */ Object.create(null);
    for (const [endpoint, definition] of Object.entries(this.spec.methods)) {
      const separator = endpoint.indexOf("/");
      const namespace = endpoint.slice(0, separator);
      const method = endpoint.slice(separator + 1);
      const parameters = definition.parameters.map((parameter) => ({ ...parameter, wire: parameter.wire ?? parameter.name }));
      const descriptor = {
        ...definition,
        id: `${this.spec.package}#${endpoint}`,
        namespace,
        method,
        parameters,
        result: definition.result.description === void 0 ? definition.result : new ResultValue(definition.result)
      };
      if (definition.invocation.kind === "direct") {
        const inputs = [];
        const direct = Object.assign(descriptor, {
          input(options) {
            const strict = options?.strict === true;
            return inputs[strict ? 1 : 0] ??= new NamedInput(parameters, strict, zod);
          },
          invoke(remote, input, signal) {
            const named = input;
            const values = parameters.map((parameter) => named[parameter.wire]);
            if (definition.cancellation !== void 0)
              values.push(signal);
            const receiver = Reflect.get(remote, namespace);
            const call = Reflect.get(receiver, method);
            return call.apply(receiver, values);
          }
        });
        methods[endpoint] = direct;
      }
      descriptors.push(descriptor);
    }
    return this.index = { descriptors, methods };
  }
};
function optional2(parameter) {
  return parameter.source === "json" && parameter.acceptsUndefined === true;
}
var NamedInput = class {
  parameters;
  strict;
  zod;
  schema;
  projection;
  constructor(parameters, strict, zod) {
    this.parameters = parameters;
    this.strict = strict;
    this.zod = zod;
  }
  codec(parameter) {
    return this.strict ? parameter.strictCodec : parameter.codec;
  }
  create = () => this.schema ??= this.zod.strictObject(Object.fromEntries(this.parameters.map((parameter) => {
    const value = this.codec(parameter).create();
    return [parameter.wire, optional2(parameter) ? value.optional() : value.nonoptional()];
  })));
  get jsonSchema() {
    return this.project().jsonSchema;
  }
  get jsonSchemaError() {
    return this.project().jsonSchemaError;
  }
  project() {
    if (this.projection !== void 0)
      return this.projection;
    const unavailable = this.parameters.find((parameter) => this.codec(parameter).jsonSchema === void 0);
    if (unavailable !== void 0) {
      return this.projection = { jsonSchemaError: this.codec(unavailable).jsonSchemaError ?? `No JSON Schema for parameter ${unavailable.wire}` };
    }
    return this.projection = {
      jsonSchema: {
        type: "object",
        properties: Object.fromEntries(this.parameters.map((parameter) => [parameter.wire, {
          ...this.codec(parameter).jsonSchema,
          ...parameter.description === void 0 ? {} : { description: parameter.description }
        }])),
        required: this.parameters.filter((parameter) => !optional2(parameter)).map((parameter) => parameter.wire),
        additionalProperties: false
      }
    };
  }
};
var ResultValue = class {
  spec;
  projection;
  constructor(spec) {
    this.spec = spec;
  }
  get mode() {
    return this.spec.mode;
  }
  get typeSymbol() {
    return this.spec.typeSymbol;
  }
  get create() {
    return this.spec.create;
  }
  get decode() {
    return this.spec.decode;
  }
  get encode() {
    return this.spec.encode;
  }
  get description() {
    return this.spec.description;
  }
  get jsonSchemaError() {
    return this.spec.jsonSchemaError;
  }
  get jsonSchema() {
    if (this.projection === void 0) {
      const schema = this.spec.jsonSchema;
      this.projection = { value: schema === void 0 ? void 0 : { ...schema, description: this.spec.description } };
    }
    return this.projection.value;
  }
};

// vendor/dsh-voice-speech-doubao/lib/typert.remote-client.js
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema$value ??= external_exports.object({
  "credentialRefs": external_exports.object({
    "apiKey": external_exports.string(),
    "appId": external_exports.string(),
    "accessToken": external_exports.string(),
    "deepseekApiKey": external_exports.string().optional().describe("DeepSeek API key reference name; absent on old Hosts.")
  }).optional().describe("Reference names only; secret values never leave the Host."),
  "asrProvider": external_exports.union([external_exports.literal("deepseek"), external_exports.literal("doubao")]).optional(),
  "ttsProvider": external_exports.union([external_exports.literal("deepseek"), external_exports.literal("doubao")]).optional(),
  "deepseekSpeaker": external_exports.union([external_exports.literal("stella"), external_exports.literal("tide")]).optional(),
  "voice": external_exports.object({
    "speaker": external_exports.string().describe("Doubao speaker identifier."),
    "speechRate": external_exports.number().describe("Integer provider rate from -50 through 100; zero keeps the original rate."),
    "pitch": external_exports.number().describe("Integer provider pitch adjustment from -12 through 12."),
    "style": external_exports.union([external_exports.literal("natural"), external_exports.literal("gentle"), external_exports.literal("lively")]).describe("Instruction preset; natural sends no style instruction.")
  }).describe("Current saved selection; a request preview never changes it."),
  "voices": external_exports.array(external_exports.object({
    "speaker": external_exports.string().describe("Doubao speaker identifier."),
    "name": external_exports.string().describe("Official speaker name; a custom speaker uses its configured identifier."),
    "styles": external_exports.array(external_exports.union([external_exports.literal("natural"), external_exports.literal("gentle"), external_exports.literal("lively")])).describe("Styles verified for this speaker; unknown custom speakers allow natural only.")
  })).describe("Compatible speaker presets, including the configured custom speaker when needed."),
  "settingsNamespace": external_exports.string().optional().describe("Loader entry id used by ConfigForm; absent outside a profile composition."),
  "sampleRate": external_exports.number().describe("Mono PCM16 synthesis sample rate in Hz."),
  "silenceMs": external_exports.number().describe("Silence duration ending one recorded utterance."),
  "maxUtteranceMs": external_exports.number().describe("Maximum duration of one utterance."),
  "threshold": external_exports.number().describe("Minimum microphone RMS treated as speech."),
  "minSpeechMs": external_exports.number().describe("Minimum sustained microphone speech before interrupting playback."),
  "maxTextLength": external_exports.number().describe("Maximum Unicode code points accepted by one synthesis request.")
});
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema$value ??= external_exports.object({
  "deepseekSpeaker": external_exports.union([external_exports.literal("stella"), external_exports.literal("tide")]).optional(),
  "text": external_exports.string().describe("Plain text to speak."),
  "voice": external_exports.object({
    "speaker": external_exports.string().describe("Doubao speaker identifier."),
    "speechRate": external_exports.number().describe("Integer provider rate from -50 through 100; zero keeps the original rate."),
    "pitch": external_exports.number().describe("Integer provider pitch adjustment from -12 through 12."),
    "style": external_exports.union([external_exports.literal("natural"), external_exports.literal("gentle"), external_exports.literal("lively")]).describe("Instruction preset; natural sends no style instruction.")
  }).optional().describe("Complete preview selection; omission captures the current saved Host defaults.")
});
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema$value ??= external_exports.object({
  "sampleRate": external_exports.number().optional().describe("Actual rate for this request, including after provider changes."),
  "audio": external_exports.string().describe("Canonical base64 audio, using the catalog's sample rate."),
  "provider": external_exports.union([external_exports.literal("deepseek"), external_exports.literal("doubao")]).optional().describe("Saved provider that performed this synthesis; absent on old Hosts.")
});
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema$value ??= external_exports.object({
  "wavBase64": external_exports.string().describe("Complete WAV bytes; audio remains transient.")
});
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema$value ??= external_exports.object({
  "text": external_exports.string().describe("Recognized text; an empty string means no speech was recognized.")
});
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema$value ??= external_exports.strictObject({
  "deepseekSpeaker": external_exports.union([external_exports.literal("stella"), external_exports.literal("tide")]).optional(),
  "text": external_exports.string().describe("Plain text to speak."),
  "voice": external_exports.strictObject({
    "speaker": external_exports.string().describe("Doubao speaker identifier."),
    "speechRate": external_exports.number().describe("Integer provider rate from -50 through 100; zero keeps the original rate."),
    "pitch": external_exports.number().describe("Integer provider pitch adjustment from -12 through 12."),
    "style": external_exports.union([external_exports.literal("natural"), external_exports.literal("gentle"), external_exports.literal("lively")]).describe("Instruction preset; natural sends no style instruction.")
  }).optional().describe("Complete preview selection; omission captures the current saved Host defaults.")
});
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema$value;
var _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema$value ??= external_exports.strictObject({
  "wavBase64": external_exports.string().describe("Complete WAV bytes; audio remains transient.")
});
var TYPERT_REMOTE = createTypertRemoteInfo({
  package: "@deepseek-ai/dsh-voice-speech-doubao",
  methods: {
    "voiceSpeech/catalog": {
      service: "voiceSpeech",
      description: "Read recording and playback preferences without starting provider requests.",
      invocation: { kind: "direct" },
      parameters: [],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceSpeechCatalog",
        create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema,
        description: "safe browser settings; credential values are never included.",
        jsonSchema: { "type": "object", "properties": { "credentialRefs": { "type": "object", "properties": { "apiKey": { "type": "string" }, "appId": { "type": "string" }, "accessToken": { "type": "string" }, "deepseekApiKey": { "type": "string", "description": "DeepSeek API key reference name; absent on old Hosts." } }, "required": ["apiKey", "appId", "accessToken"], "additionalProperties": true, "description": "Reference names only; secret values never leave the Host." }, "asrProvider": { "type": "string", "enum": ["deepseek", "doubao"] }, "ttsProvider": { "type": "string", "enum": ["deepseek", "doubao"] }, "deepseekSpeaker": { "type": "string", "enum": ["stella", "tide"] }, "voice": { "type": "object", "properties": { "speaker": { "type": "string", "description": "Doubao speaker identifier." }, "speechRate": { "type": "number", "description": "Integer provider rate from -50 through 100; zero keeps the original rate." }, "pitch": { "type": "number", "description": "Integer provider pitch adjustment from -12 through 12." }, "style": { "type": "string", "enum": ["natural", "gentle", "lively"], "description": "Instruction preset; natural sends no style instruction." } }, "required": ["speaker", "speechRate", "pitch", "style"], "additionalProperties": true, "description": "Current saved selection; a request preview never changes it." }, "voices": { "type": "array", "items": { "type": "object", "properties": { "speaker": { "type": "string", "description": "Doubao speaker identifier." }, "name": { "type": "string", "description": "Official speaker name; a custom speaker uses its configured identifier." }, "styles": { "type": "array", "items": { "type": "string", "enum": ["natural", "gentle", "lively"] }, "description": "Styles verified for this speaker; unknown custom speakers allow natural only." } }, "required": ["speaker", "name", "styles"], "additionalProperties": true }, "description": "Compatible speaker presets, including the configured custom speaker when needed." }, "settingsNamespace": { "type": "string", "description": "Loader entry id used by ConfigForm; absent outside a profile composition." }, "sampleRate": { "type": "number", "description": "Mono PCM16 synthesis sample rate in Hz." }, "silenceMs": { "type": "number", "description": "Silence duration ending one recorded utterance." }, "maxUtteranceMs": { "type": "number", "description": "Maximum duration of one utterance." }, "threshold": { "type": "number", "description": "Minimum microphone RMS treated as speech." }, "minSpeechMs": { "type": "number", "description": "Minimum sustained microphone speech before interrupting playback." }, "maxTextLength": { "type": "number", "description": "Maximum Unicode code points accepted by one synthesis request." } }, "required": ["voice", "voices", "sampleRate", "silenceMs", "maxUtteranceMs", "threshold", "minSpeechMs", "maxTextLength"], "additionalProperties": true }
      },
      sourceLocation: { "file": "packages/experimental/voice-speech-doubao/src/index.ts", "line": 151, "column": 3 }
    },
    "voiceSpeech/synthesize": {
      service: "voiceSpeech",
      description: "Stream consecutive PCM16 little-endian mono audio chunks for one sentence.",
      mode: "stream",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          description: "plain text with optional one-request preview preferences.",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceSynthesisRequest",
            create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema,
            jsonSchema: { "type": "object", "properties": { "deepseekSpeaker": { "type": "string", "enum": ["stella", "tide"] }, "text": { "type": "string", "description": "Plain text to speak." }, "voice": { "type": "object", "properties": { "speaker": { "type": "string", "description": "Doubao speaker identifier." }, "speechRate": { "type": "number", "description": "Integer provider rate from -50 through 100; zero keeps the original rate." }, "pitch": { "type": "number", "description": "Integer provider pitch adjustment from -12 through 12." }, "style": { "type": "string", "enum": ["natural", "gentle", "lively"], "description": "Instruction preset; natural sends no style instruction." } }, "required": ["speaker", "speechRate", "pitch", "style"], "additionalProperties": true, "description": "Complete preview selection; omission captures the current saved Host defaults." } }, "required": ["text"], "additionalProperties": true }
          },
          strictCodec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceSynthesisRequest",
            create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema,
            jsonSchema: { "type": "object", "properties": { "deepseekSpeaker": { "type": "string", "enum": ["stella", "tide"] }, "text": { "type": "string", "description": "Plain text to speak." }, "voice": { "type": "object", "properties": { "speaker": { "type": "string", "description": "Doubao speaker identifier." }, "speechRate": { "type": "number", "description": "Integer provider rate from -50 through 100; zero keeps the original rate." }, "pitch": { "type": "number", "description": "Integer provider pitch adjustment from -12 through 12." }, "style": { "type": "string", "enum": ["natural", "gentle", "lively"], "description": "Instruction preset; natural sends no style instruction." } }, "required": ["speaker", "speechRate", "pitch", "style"], "additionalProperties": false, "description": "Complete preview selection; omission captures the current saved Host defaults." } }, "required": ["text"], "additionalProperties": false }
          }
        }
      ],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceAudioChunk",
        create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema,
        description: "base64 audio chunks; a failure after output leaves partial audio.",
        jsonSchema: { "type": "object", "properties": { "sampleRate": { "type": "number", "description": "Actual rate for this request, including after provider changes." }, "audio": { "type": "string", "description": "Canonical base64 audio, using the catalog's sample rate." }, "provider": { "type": "string", "enum": ["deepseek", "doubao"], "description": "Saved provider that performed this synthesis; absent on old Hosts." } }, "required": ["audio"], "additionalProperties": true }
      },
      sourceLocation: { "file": "packages/experimental/voice-speech-doubao/src/index.ts", "line": 196, "column": 10 }
    },
    "voiceSpeech/transcribe": {
      service: "voiceSpeech",
      description: "Transcribe one complete WAV recording without submitting to an Agent.",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          description: "canonical base64 16 kHz mono PCM16 WAV.",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceTranscriptionRequest",
            create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema,
            jsonSchema: { "type": "object", "properties": { "wavBase64": { "type": "string", "description": "Complete WAV bytes; audio remains transient." } }, "required": ["wavBase64"], "additionalProperties": true }
          },
          strictCodec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceTranscriptionRequest",
            create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema,
            jsonSchema: { "type": "object", "properties": { "wavBase64": { "type": "string", "description": "Complete WAV bytes; audio remains transient." } }, "required": ["wavBase64"], "additionalProperties": false }
          }
        }
      ],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceTranscript",
        create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema,
        description: "final recognized text, empty when no speech was recognized.",
        jsonSchema: { "type": "object", "properties": { "text": { "type": "string", "description": "Recognized text; an empty string means no speech was recognized." } }, "required": ["text"], "additionalProperties": true }
      },
      sourceLocation: { "file": "packages/experimental/voice-speech-doubao/src/index.ts", "line": 169, "column": 9 }
    }
  }
}, external_exports);
var typert_remote_client_default = TYPERT_REMOTE;

// vendor/dsh-personal-agent/lib/typert.remote-client.js
var _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema$value;
var _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema$value ??= external_exports.string();
var _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema$value;
var _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema$value ??= external_exports.object({
  "active": external_exports.literal(true)
});
var _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema$value;
var _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema$value ??= external_exports.object({
  "defaultCallPrompt": external_exports.string().optional().describe("Built-in call guidance; absent on older Hosts."),
  "settingsNamespace": external_exports.string().optional().describe("Omitted when the service was mounted without a Loader entry."),
  "basePrompt": external_exports.string().describe("Persona text used for ordinary conversation and task execution."),
  "callPrompt": external_exports.string().describe("Additional response guidance while the Session has a connected voice call.")
});
var _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema$value;
var _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema$value ??= external_exports.string();
var TYPERT_REMOTE2 = createTypertRemoteInfo({
  package: "@deepseek-ai/dsh-personal-agent",
  methods: {
    "personalAgent/call": {
      service: "personalAgent",
      description: "Hold voice context until the caller disconnects, the Session closes, or this service unloads.",
      mode: "stream",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "sessionId",
          description: "existing live Session whose next request receives the voice state.",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-session/types#SessionId",
            create: _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema,
            jsonSchema: { "type": "string" }
          },
          strictCodec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-session/types#SessionId",
            create: _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema,
            jsonSchema: { "type": "string" }
          }
        }
      ],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "@deepseek-ai/dsh-personal-agent/types#PersonalAgentCallState",
        create: _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema,
        description: "one acknowledgement after registration; closing the stream withdraws only its own call.",
        jsonSchema: { "type": "object", "properties": { "active": { "type": "boolean", "const": true } }, "required": ["active"], "additionalProperties": true }
      },
      sourceLocation: { "file": "packages/experimental/personal-agent/src/index.ts", "line": 92, "column": 10 }
    },
    "personalAgent/catalog": {
      service: "personalAgent",
      description: "Read saved guidance and its configuration namespace without starting a conversation.",
      invocation: { kind: "direct" },
      parameters: [],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "@deepseek-ai/dsh-personal-agent/types#PersonalAgentCatalog",
        create: _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema,
        description: "saved prompts and the addressable settings entry, when present.",
        jsonSchema: { "type": "object", "properties": { "defaultCallPrompt": { "type": "string", "description": "Built-in call guidance; absent on older Hosts." }, "settingsNamespace": { "type": "string", "description": "Omitted when the service was mounted without a Loader entry." }, "basePrompt": { "type": "string", "description": "Persona text used for ordinary conversation and task execution." }, "callPrompt": { "type": "string", "description": "Additional response guidance while the Session has a connected voice call." } }, "required": ["basePrompt", "callPrompt"], "additionalProperties": true }
      },
      sourceLocation: { "file": "packages/experimental/personal-agent/src/index.ts", "line": 79, "column": 3 }
    }
  }
}, external_exports);
var typert_remote_client_default2 = TYPERT_REMOTE2;

// src/ui/remotes.js
var REMOTE_CONTRIBUTIONS = [
  { name: "voiceSpeech", contribution: typert_remote_client_default },
  { name: "personalAgent", contribution: typert_remote_client_default2 }
];
function attachVoiceRemotes(ctx) {
  let disposed = false;
  let release = null;
  const register = () => {
    void mountVoiceRemotes(ctx).then(
      (mounted) => {
        if (disposed) {
          void mounted().catch(() => {
          });
          return;
        }
        release = mounted;
      },
      (error51) => {
        void error51;
      }
    );
  };
  if (typeof ctx.effect === "function") ctx.effect(register);
  else register();
  return () => {
    disposed = true;
    if (release !== null) {
      const mounted = release;
      release = null;
      void mounted().catch(() => {
      });
    }
  };
}
async function mountVoiceRemotes(ctx) {
  const state = ctx.__vgRemoteMount ??= { mounts: [], done: null };
  if (state.done !== null) return state.done;
  state.done = (async () => {
    try {
      for (const { name, contribution } of REMOTE_CONTRIBUTIONS) {
        state.mounts.push({ name, release: await ctx.remote.$mount(contribution) });
      }
    } catch (error51) {
      await unmount(state);
      throw error51;
    }
    return () => unmount(state);
  })();
  return state.done;
}
async function unmount(state) {
  const mounts = state.mounts.splice(0).reverse();
  state.done = null;
  for (const { release } of mounts) {
    try {
      await release?.();
    } catch {
    }
  }
}

// src/shared/version.js
var vgRelease = "v0.10.3";

// src/ui/sidebar.js
function createSidebarEntry({ h, React }) {
  return function makeSidebarEntry(channel, gate = {}) {
    function SidebarPhoneIcon() {
      return h("svg", {
        viewBox: "0 0 24 24",
        "aria-hidden": true,
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.7,
        strokeLinecap: "round",
        strokeLinejoin: "round"
      }, h("path", {
        d: "M6.6 3.9a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z"
      }));
    }
    return function VoiceSidebarEntry({ children = null, wide = true } = {}) {
      const [snapshot, setSnapshot] = React.useState(() => channel.getSnapshot());
      React.useEffect(() => {
        const unsubscribe = channel.subscribe(() => setSnapshot(channel.getSnapshot()));
        return unsubscribe;
      }, []);
      const active = snapshot.phase !== "idle";
      const seconds = Math.max(0, Math.floor(Number(snapshot.duration) || 0));
      const title = active ? t("打开语音通话窗口", "Open the call window") : t("开始语音通话", "Start a voice call");
      const label = active ? `${clockText(seconds)} · ${t("通话中", "In call")}` : t("语音通话", "Voice call");
      const classes = ["vg-side-entry", wide ? "" : "rail", active ? "live" : ""].filter(Boolean).join(" ");
      return h(
        "div",
        { style: { display: "grid", gap: 4, width: "100%", minWidth: 0 } },
        h("div", { style: { display: "flex", width: "100%", minWidth: 0 } }, children),
        h(
          "button",
          {
            type: "button",
            className: classes,
            title: `${title} · ${vgRelease}`,
            "aria-label": title,
            "data-testid": "voice-global-sidebar-entry",
            onClick: () => {
              if (!active) {
                if (typeof gate.dial === "function") void gate.dial(channel, {});
                else void channel.start();
              } else appBus.emit(BUS.showWindow);
            }
          },
          h(SidebarPhoneIcon),
          wide ? h("span", { className: "vg-side-label" }, t("语音通话", "Voice call")) : null,
          wide ? h("span", {
            className: "vg-release",
            style: {
              flexShrink: 0,
              fontSize: 12,
              fontWeight: 600,
              lineHeight: "18px",
              padding: "0 6px",
              borderRadius: 6,
              background: "color-mix(in srgb, currentColor 9%, transparent)"
            }
          }, vgRelease) : null,
          wide && active ? h("span", { className: "vg-side-time" }, clockText(seconds)) : null,
          active ? h("span", { className: "vg-side-dot" }) : null
        )
      );
    };
  };
}

// src/shared/channel-state.js
var IDLE_SNAPSHOT = Object.freeze({
  phase: "idle",
  level: 0,
  userText: "",
  assistantText: "",
  error: null,
  sessionId: null,
  duration: 0,
  recording: false,
  stage: "",
  activity: "",
  agentActive: false,
  agentMs: 0,
  waitedMs: 0,
  micMuted: false,
  speakerMuted: false,
  autoMuted: false,
  speakingKind: ""
});

// src/ui/composer.js
function errorText2(state) {
  const error51 = state?.error;
  if (typeof error51 === "string") return error51 || "出错了";
  if (error51 && typeof error51 === "object" && typeof error51.message === "string") return error51.message;
  return "出错了";
}
function composerStatusOf(state) {
  if (state.phase === "error") return errorText2(state);
  if (state.phase === "starting") return t("连接中…", "Connecting…");
  if ((state.micMuted === true || state.autoMuted === true) && (state.phase === "listening" || state.recording)) {
    return state.autoMuted === true && state.micMuted !== true ? t("AI 工作中 · 麦克风已自动静音", "Agent is working · microphone auto-muted") : t("麦克风已静音", "Microphone muted");
  }
  if (state.recording) return t("正在听你说…", "Listening to you…");
  if (state.phase === "speaking" && state.speakingKind === "answer") {
    return t("AI 正在说话", "AI is speaking");
  }
  const activity = String(state.activity || "");
  if (state.agentActive === true || state.phase === "thinking" || state.speakingKind === "filler") {
    if (state.stage === "transcribing") return t("正在识别…", "Transcribing…");
    if (state.stage === "queued") return t("等上一轮回答完", "After the previous answer");
    return t(
      `深度求索${activity === "" ? "" : ` · ${activity}`}…`,
      `DeepSeek working${activity === "" ? "" : ` · ${activity}`}…`
    );
  }
  return t("在听 · 直接说话", "Listening · just talk");
}
function createComposerEntry({ h, React }) {
  function phoneIcon(down) {
    return h("svg", {
      viewBox: "0 0 24 24",
      width: 18,
      height: 18,
      "aria-hidden": true,
      style: { display: "block", transform: down ? "rotate(135deg)" : "none" }
    }, h("path", {
      fill: "currentColor",
      d: "M6.6 3.8a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z"
    }));
  }
  return function makeComposerEntry(getChannel) {
    const statusOf = composerStatusOf;
    const panel = (rows, status, state, locked, live, mic, spot, dragPanel, resetPanelSpot, panelRef) => h(
      "div",
      {
        ref: panelRef,
        className: `vg-panel${spot === null ? "" : " floating"}`,
        "data-testid": "voice-global-composer-panel",
        style: spot === null ? void 0 : { transform: `translate(${spot.dx}px, ${spot.dy}px)` }
      },
      h(
        "div",
        {
          className: "vg-panel-head",
          // Drag anywhere on the header. A draggable gutter lets the user push
          // the panel aside and type into the composer while the reply is read
          // aloud, without hanging up.
          onPointerDown: (event) => dragPanel(event),
          onDoubleClick: () => resetPanelSpot(),
          title: t("拖动可移到别处，空出输入框；双击回到原位", "Drag to move it aside and free the composer; double-click to restore")
        },
        h("span", { className: `vg-panel-dot vg-panel-dot-${state.phase === "error" ? "error" : state.recording ? "live" : state.phase}` }),
        h("span", { className: "vg-panel-title" }, `${t("语音通话", "Voice call")} ${vgRelease}`),
        h("span", { className: "vg-panel-status", role: "status" }, status),
        h("span", { className: "vg-panel-time" }, clockText(state.duration)),
        spot === null ? null : h("button", {
          key: "dock",
          type: "button",
          className: "vg-panel-dock",
          title: t("收回输入框", "Put it back in the composer"),
          "aria-label": t("收回输入框", "Put it back in the composer"),
          onClick: resetPanelSpot,
          onMouseDown: (event) => event.stopPropagation()
        }, h("span", { "aria-hidden": true }, "▣"))
      ),
      rows.length === 0 ? h("p", { className: "vg-panel-hint" }, t("直接说话，说完停一下就自动发送", "Just talk; a pause sends it")) : h("div", { className: "vg-panel-scene" }, ...rows.map((row) => h(
        "div",
        { className: `vg-panel-row${row.ai ? " ai" : ""}`, key: row.key },
        h("span", { className: "vg-panel-who" }, row.who),
        h("span", { className: "vg-panel-text" }, row.text)
      ))),
      h(
        "div",
        { className: "vg-panel-controls" },
        h(
          "button",
          {
            type: "button",
            // Auto-mute (the Agent is working) silences the microphone just like
            // the manual switch does, so the control has to look muted either way
            // — otherwise the icon claims the mic is live while it is not.
            className: `vg-panel-btn${mic.muted ? " on" : ""}${mic.auto ? " auto" : ""}`,
            "aria-pressed": mic.muted ? "true" : "false",
            "data-auto-muted": mic.auto ? "true" : "false",
            disabled: locked,
            title: mic.auto ? t("AI 工作中 · 麦克风已自动静音", "Agent is working · microphone auto-muted") : mic.muted ? t("取消静音", "Unmute") : t("静音", "Mute"),
            onClick: () => live.toggleMicMute(),
            onMouseDown: (event) => event.preventDefault()
          },
          h("span", { className: "vg-panel-ico" }, h(MicGlyph, { muted: mic.muted || mic.auto, auto: mic.auto })),
          h("span", null, mic.label)
        ),
        h(
          "button",
          {
            type: "button",
            className: `vg-panel-btn${state.speakerMuted === true ? " on" : ""}`,
            "aria-pressed": state.speakerMuted === true ? "true" : "false",
            disabled: locked,
            title: state.speakerMuted ? t("恢复播放", "Unmute the reply") : t("静音播放", "Mute the reply"),
            onClick: () => live.toggleSpeakerMute(),
            onMouseDown: (event) => event.preventDefault()
          },
          h("span", { className: "vg-panel-ico" }, h(SpeakerGlyph)),
          h("span", null, state.speakerMuted ? t("恢复播放", "Unmute") : t("播放", "Speaker"))
        ),
        h(
          "button",
          {
            type: "button",
            className: "vg-panel-btn hang",
            disabled: locked,
            title: t("挂断", "Hang up"),
            onClick: () => void live.stop(),
            onMouseDown: (event) => event.preventDefault()
          },
          h("span", { className: "vg-panel-ico" }, h(PhoneGlyph, { hangup: true })),
          h("span", null, t("挂断", "Hang up"))
        )
      )
    );
    return function VoiceComposerEntry({ locked = false, onActiveChange, channel: scoped, startCall } = {}) {
      const channel = scoped ?? getChannel() ?? null;
      const [snapshot, setSnapshot] = React.useState(() => channel?.getSnapshot() ?? IDLE_SNAPSHOT);
      const [lastUtterance, setLastUtterance] = React.useState("");
      const [spot, setSpot] = React.useState(null);
      const dragRef = React.useRef(null);
      const panelRef = React.useRef(null);
      const moveTo = (dx, dy) => {
        const node = panelRef.current;
        const box = node?.getBoundingClientRect() ?? { left: 0, top: 0, width: 360, height: 140 };
        const baseLeft = box.left - (spot?.dx ?? 0);
        const baseTop = box.top - (spot?.dy ?? 0);
        const maxDx = Math.max(0, window.innerWidth - baseLeft - box.width - 8);
        const minDx = -(baseLeft - 8);
        const maxDy = Math.max(0, window.innerHeight - baseTop - box.height - 8);
        const minDy = -(baseTop - 8);
        setSpot({
          dx: Math.round(Math.min(Math.max(minDx, dx), maxDx)),
          dy: Math.round(Math.min(Math.max(minDy, dy), maxDy))
        });
      };
      const dragPanel = (event) => {
        if (event.button !== void 0 && event.button !== 0) return;
        if (event.target?.closest?.("button")) return;
        const panel2 = event.currentTarget?.closest?.(".vg-panel");
        if (panel2 === null || panel2 === void 0) return;
        const box = panel2.getBoundingClientRect();
        dragRef.current = { offsetX: event.clientX - box.left, offsetY: event.clientY - box.top, moved: false, box };
        const startX = event.clientX;
        const startY = event.clientY;
        const startDx = spot?.dx ?? 0;
        const startDy = spot?.dy ?? 0;
        const onMove = (move) => {
          const drag = dragRef.current;
          if (drag === null) return;
          const dx = move.clientX - startX;
          const dy = move.clientY - startY;
          if (!drag.moved && Math.hypot(dx, dy) < 3) return;
          drag.moved = true;
          moveTo(startDx + dx, startDy + dy);
        };
        const onUp = () => {
          dragRef.current = null;
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        if (event.detail === 0 || event.pointerType === "mouse") {
          try {
            window.getSelection()?.removeAllRanges();
          } catch {
          }
        }
      };
      const resetPanelSpot = () => setSpot(null);
      const enabled = loadSettings().composerEntry !== false;
      React.useEffect(() => {
        if (channel === null) {
          setSnapshot(IDLE_SNAPSHOT);
          return () => {
          };
        }
        setSnapshot(channel?.getSnapshot() ?? IDLE_SNAPSHOT);
        const unsubscribe = channel.subscribe(() => setSnapshot(channel?.getSnapshot() ?? IDLE_SNAPSHOT));
        const onSettings = () => setSnapshot({ ...channel?.getSnapshot() ?? IDLE_SNAPSHOT });
        const offSettings = appBus.on(BUS.settingsChanged, onSettings);
        return () => {
          unsubscribe();
          offSettings();
        };
      }, [channel]);
      const phase = snapshot.phase;
      const active = phase !== "idle" && phase !== "error";
      React.useEffect(() => {
        const text = String(snapshot.userText ?? "").trim();
        if (text !== "") setLastUtterance(text);
        else if (!active) setLastUtterance("");
      }, [snapshot.userText, active]);
      const expanded = active || phase === "error";
      React.useEffect(() => {
        if (typeof onActiveChange !== "function") return;
        onActiveChange(expanded);
        return () => onActiveChange(false);
      }, [expanded]);
      if (!enabled) return null;
      const micMuted = snapshot.micMuted === true;
      const autoMuted = snapshot.autoMuted === true && snapshot.micMuted !== true;
      const micLabel = micMuted ? t("取消静音", "Unmute") : autoMuted ? t("自动静音", "Auto-muted") : t("静音", "Mute");
      const rows = [];
      const user = String(snapshot.userText ?? "").trim();
      const shown = user !== "" ? user : lastUtterance;
      if (shown !== "") rows.push({ key: "me", who: t("你", "You"), text: shown, ai: false });
      if (expanded) return panel(rows, statusOf(snapshot), snapshot, locked, channel, { muted: micMuted, auto: autoMuted, label: micLabel }, spot, dragPanel, resetPanelSpot, panelRef);
      const label = t("开始语音通话", "Start a voice call");
      return h(
        "div",
        { className: "vg-entry", "data-phase": phase },
        h("button", {
          type: "button",
          className: "vg-entry-btn",
          title: `${label} · ${vgRelease}`,
          "aria-label": label,
          "data-testid": "voice-global-composer-entry",
          disabled: locked,
          onClick: () => {
            if (typeof startCall === "function") void startCall();
            else void channel?.start();
          },
          onMouseDown: (event) => event.preventDefault()
        }, h("span", { className: "vg-entry-ico" }, h(PhoneGlyph)))
      );
    };
  };
  function MicGlyph({ muted = false, auto = false } = {}) {
    return h(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 16,
        height: 16,
        "aria-hidden": true,
        focusable: "false",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.6,
        strokeLinecap: "round",
        strokeLinejoin: "round"
      },
      h("path", { d: "M9 3.5h6v10a3 3 0 0 1-6 0z" }),
      h("path", { d: "M5.5 11.5a6.5 6.5 0 0 0 13 0" }),
      h("path", { d: "M12 18v3" }),
      muted ? h("path", { d: "M4 4l16 16" }) : null,
      // A small dot in the corner: muted, but by the Agent rather than by hand.
      auto ? [
        h("circle", { key: "dot-bg", cx: 18.5, cy: 5.5, r: 3.6, fill: "currentColor", stroke: "none", opacity: 0.18 }),
        h("circle", { key: "dot", cx: 18.5, cy: 5.5, r: 1.7, fill: "currentColor", stroke: "none" })
      ] : null
    );
  }
  function SpeakerGlyph() {
    return h(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 16,
        height: 16,
        "aria-hidden": true,
        focusable: "false",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.6,
        strokeLinecap: "round",
        strokeLinejoin: "round"
      },
      h("path", { d: "M4 9.5h3l4-3v11l-4-3H4z" }),
      h("path", { d: "M15.5 9a4 4 0 0 1 0 6" })
    );
  }
  function PhoneGlyph() {
    return h("svg", {
      viewBox: "0 0 24 24",
      width: 18,
      height: 18,
      "aria-hidden": true,
      focusable: "false",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.5,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    }, h("path", {
      d: "M6.6 3.9a2 2 0 0 1 2.7.5l1.4 2a2 2 0 0 1-.3 2.6l-.8.7c.5 1.5 1.7 2.7 3.2 3.2l.7-.8a2 2 0 0 1 2.6-.3l2 1.4a2 2 0 0 1 .5 2.7l-1 1.4a2.4 2.4 0 0 1-2.5 1C9.8 17.6 6.4 14.2 5 8.9a2.4 2.4 0 0 1 1-2.5z"
    }));
  }
  const styles = {
    layer: {
      position: "fixed",
      inset: "0",
      pointerEvents: "none",
      zIndex: 2147483600
    },
    root: {
      position: "absolute",
      right: "24px",
      bottom: "110px",
      margin: 0
    },
    // Idle control
    startButton: {
      display: "inline-flex",
      alignItems: "center",
      gap: 8,
      height: 40,
      padding: "0 16px 0 12px",
      borderRadius: 20,
      border: "1px solid rgba(47,111,237,.55)",
      background: "#2f6fed",
      color: "#fff",
      font: "inherit",
      fontSize: 13,
      fontWeight: 600,
      cursor: "pointer",
      boxShadow: "0 4px 14px rgba(47,111,237,.35)"
    },
    startIcon: { display: "grid", placeItems: "center", width: 18, height: 18 },
    // Active call card
    callCard: {
      width: 236,
      borderRadius: 18,
      padding: "12px 14px 10px",
      background: "var(--dsw-alias-bg-elevated, #fff)",
      color: "var(--dsw-alias-text-primary, #111)",
      border: "1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.10))",
      boxShadow: "0 12px 36px rgba(0,0,0,.18)",
      font: "inherit",
      pointerEvents: "auto"
    },
    callHeader: { display: "flex", alignItems: "center", gap: 8 },
    callStatusDot: (speaking, phase) => ({
      width: 8,
      height: 8,
      borderRadius: 4,
      background: phase === "error" ? "#d9534f" : speaking ? "#2f9e6e" : "#3b82f6",
      boxShadow: `0 0 0 4px ${phase === "error" ? "rgba(217,83,79,.15)" : speaking ? "rgba(47,158,110,.15)" : "rgba(59,130,246,.15)"}`
    }),
    callStatusText: { flex: 1, fontSize: 13, fontWeight: 600 },
    callTimer: {
      fontSize: 13,
      fontVariantNumeric: "tabular-nums",
      opacity: 0.6,
      letterSpacing: 0.3
    },
    callBody: { display: "grid", gap: 8, justifyItems: "center", padding: "10px 0 6px" },
    wave: { display: "flex", alignItems: "center", gap: 4, height: 34 },
    waveBar: {
      display: "block",
      width: 4,
      borderRadius: 2,
      background: "#2f6fed",
      transition: "height .12s ease-out"
    },
    callHint: { fontSize: 11.5, opacity: 0.62, textAlign: "center" },
    callError: {
      fontSize: 11.5,
      color: "#c0392b",
      textAlign: "center",
      wordBreak: "break-word",
      maxWidth: 200
    },
    transcript: {
      width: "100%",
      display: "grid",
      gap: 4,
      maxHeight: 92,
      overflow: "auto",
      padding: "6px 8px",
      borderRadius: 10,
      background: "var(--dsw-alias-bg-subtle, rgba(127,127,127,.07))"
    },
    transcriptRow: { display: "flex", gap: 6, fontSize: 11.5, alignItems: "baseline" },
    transcriptRole: { opacity: 0.5, minWidth: 20 },
    transcriptText: { flex: 1, whiteSpace: "pre-wrap", wordBreak: "break-word" },
    callActions: { display: "flex", alignItems: "center", justifyContent: "center", gap: 14, paddingTop: 4 },
    circleButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      cursor: "pointer",
      border: "1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))",
      background: "transparent",
      color: "inherit",
      fontSize: 15,
      display: "grid",
      placeItems: "center",
      opacity: 0.7
    },
    hangupButton: {
      width: 46,
      height: 34,
      borderRadius: 17,
      cursor: "pointer",
      border: "none",
      background: "#e5484d",
      color: "#fff",
      display: "grid",
      placeItems: "center",
      boxShadow: "0 4px 12px rgba(229,72,77,.35)"
    },
    sheet: {
      display: "grid",
      gap: 8,
      marginTop: 8,
      paddingTop: 8,
      borderTop: "1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.08))"
    },
    sheetRow: { display: "flex", alignItems: "center", gap: 8, fontSize: 11.5 },
    sheetLabel: { opacity: 0.6, minWidth: 28 },
    sheetSlider: { flex: 1 },
    sheetButton: {
      padding: "6px 10px",
      borderRadius: 8,
      cursor: "pointer",
      fontSize: 12,
      border: "1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))",
      background: "transparent",
      color: "inherit"
    },
    // Settings page (unchanged shapes, kept names)
    page: { display: "grid", gap: 10, maxWidth: 560, padding: "4px 0 16px" },
    h3: { margin: 0, fontSize: 15 },
    hint: { margin: 0, opacity: 0.65, fontSize: 12, lineHeight: 1.5 },
    statusBox: {
      display: "grid",
      gap: 4,
      padding: 10,
      borderRadius: 10,
      border: "1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.12))",
      background: "var(--dsw-alias-bg-subtle, rgba(127,127,127,.06))"
    },
    statusLine: { display: "flex", gap: 8, alignItems: "baseline" },
    field: { display: "grid", gap: 4 },
    fieldLabel: { fontSize: 12, opacity: 0.7, minWidth: 96 },
    input: {
      padding: "6px 8px",
      borderRadius: 8,
      fontSize: 13,
      border: "1px solid var(--dsw-alias-border-subtle, rgba(0,0,0,.16))",
      background: "var(--dsw-alias-bg-elevated, #fff)",
      color: "inherit"
    },
    text: { flex: 1, whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 96, overflow: "auto" },
    error: { color: "#c0392b" },
    actions: { display: "flex", gap: 8, alignItems: "center", marginTop: 4 },
    primary: {
      padding: "6px 14px",
      borderRadius: 8,
      cursor: "pointer",
      fontSize: 13,
      border: "1px solid transparent",
      background: "#2f6fed",
      color: "#fff"
    },
    ghost: { border: "none", background: "transparent", cursor: "pointer", color: "inherit", opacity: 0.6, padding: "4px 6px" }
  };
}

// src/ui/settings/controls.js
function createControls({ h, draft, set: set2 }) {
  const row = (key, label, subLabel, control, value, options = {}) => h(
    "div",
    {
      className: `vg-set-row${options.className ? ` ${options.className}` : ""}`
    },
    h("span", { className: "vg-set-key" }, label, subLabel ? h("small", null, subLabel) : null),
    h("div", { className: "vg-set-ctl" }, control, options.unit ? h("span", { className: "vg-set-unit" }, options.unit) : null),
    value !== void 0 && value !== null ? h("span", { className: "vg-set-val" }, value) : null
  );
  const numberInput = (key, options, extra) => h("input", {
    type: "number",
    className: `vg-set-input num${extra === void 0 ? "" : ` ${extra}`}`,
    value: draft[key],
    ...options,
    onChange: (event) => set2(key, Number(event.target.value))
  });
  const range = (key, options) => h("input", {
    type: "range",
    className: "vg-set-range",
    value: draft[key],
    ...options,
    onChange: (event) => set2(key, Number(event.target.value))
  });
  const toggle = (key) => h("button", {
    type: "button",
    className: "vg-set-switch",
    role: "switch",
    "aria-checked": String(draft[key] !== false),
    "aria-label": key,
    onClick: () => {
      set2(key, draft[key] === false);
    }
  });
  const select = (key, options) => h("select", {
    className: "vg-set-select",
    value: draft[key] ?? "",
    onChange: (event) => set2(key, event.target.value)
  }, ...options);
  const segment = (key, values) => h(
    "div",
    { className: "vg-set-seg", role: "group" },
    ...values.map(([value, label]) => h("button", {
      key: value,
      type: "button",
      "aria-pressed": String((draft[key] ?? "") === value),
      onClick: () => set2(key, value)
    }, label))
  );
  function skinSegment(draft2, set3) {
    const values = [
      ["auto", t("跟随 DSH 主题", "Follow DSH")],
      ["paper", t("始终浅色", "Always light")],
      ["night", t("始终深色", "Always dark")]
    ];
    return h(
      "div",
      { className: "vg-set-seg", role: "group" },
      ...values.map(([value, label]) => h("button", {
        key: value,
        type: "button",
        "aria-pressed": String((draft2.skin ?? "auto") === value),
        onClick: () => set3("skin", value)
      }, label))
    );
  }
  return { row, numberInput, range, toggle, select, segment, skinSegment };
}

// src/ui/settings/status.js
function computeStatus({ dirty = 0, saveResult = null, readError = false } = {}) {
  if (dirty > 0) {
    return { text: `未保存的改动 ${dirty} 项`, state: "dirty", expandable: false, detail: [] };
  }
  const failures = Array.isArray(saveResult?.failures) ? saveResult.failures : [];
  if (failures.length > 0) {
    const total = Number(saveResult.total) || 0;
    const applied = Math.max(0, total - failures.length);
    return {
      text: `已保存 ${applied}/${total}：${failures[0]}未生效`,
      state: "partial",
      expandable: true,
      detail: failures
    };
  }
  if (readError) {
    return { text: "语音服务配置读取失败", state: "read-error", expandable: false, detail: [] };
  }
  return { text: "已保存", state: "saved", expandable: false, detail: [] };
}

// src/ui/settings/page.js
function createSettingsPage({ h, React, cards, speechOf, callObserver }) {
  return function VoiceGlobalSettings() {
    const [draft, setDraft] = React.useState(() => loadSettings());
    const [status, setStatus] = React.useState(null);
    const [note, setNote] = React.useState("");
    const [microphones, setMicrophones] = React.useState([]);
    const [readError, setReadError] = React.useState(false);
    const [savedDraft, setSavedDraft] = React.useState(() => loadSettings());
    const [serviceDirty, setServiceDirty] = React.useState(0);
    const [saveResult, setSaveResult] = React.useState(null);
    const [, setCredentialState] = React.useState("unknown");
    const [hint, setHint] = React.useState("");
    const [saving, setSaving] = React.useState(false);
    const savingRef = React.useRef(false);
    const serviceApi = React.useRef({});
    const pacingTouched = React.useRef(false);
    const [tab, setTab] = React.useState("service");
    React.useEffect(() => {
      navigator.mediaDevices?.enumerateDevices?.().then((devices) => {
        setMicrophones(devices.filter((device) => device.kind === "audioinput" && device.deviceId));
      }).catch(() => {
      });
    }, []);
    React.useEffect(() => {
      let cancelled = false;
      const speech = speechOf();
      if (!speech) {
        setStatus({ available: false });
        return;
      }
      void (async () => {
        try {
          const catalog = unwrap(await speech.catalog(new AbortController().signal));
          if (!cancelled) setStatus({ available: true, catalog });
        } catch (error51) {
          if (!cancelled) setStatus({ available: false, error: String(error51?.message ?? error51) });
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []);
    const set2 = (key, value) => {
      setNote("");
      if (key === "silenceMs" || key === "firstChunkChars") pacingTouched.current = true;
      setDraft((current) => ({ ...current, [key]: value }));
    };
    const pacingPending = pacingPromptPending();
    const pacingWriteFailed = () => {
      setHint(t(
        "保存失败：无法写入本机设置，请检查浏览器存储空间或权限后重试。",
        "Save failed: local settings could not be written. Check storage space or permissions and try again."
      ));
    };
    const useNewPacing = () => {
      if (savingRef.current) return;
      try {
        const next = acceptPacingDefaults();
        pacingTouched.current = false;
        setHint("");
        setDraft((current) => ({
          ...current,
          silenceMs: next.silenceMs,
          firstChunkChars: next.firstChunkChars,
          pacingChoice: next.pacingChoice
        }));
        setSavedDraft((current) => ({
          ...current,
          silenceMs: next.silenceMs,
          firstChunkChars: next.firstChunkChars,
          pacingChoice: next.pacingChoice
        }));
      } catch {
        pacingWriteFailed();
      }
    };
    const keepMyPacing = () => {
      if (savingRef.current) return;
      try {
        const next = keepPacing();
        pacingTouched.current = false;
        setHint("");
        setDraft((current) => ({ ...current, pacingChoice: next.pacingChoice }));
        setSavedDraft((current) => ({ ...current, pacingChoice: next.pacingChoice }));
      } catch {
        pacingWriteFailed();
      }
    };
    const prefDirty = Object.keys({ ...draft, ...savedDraft }).filter((key) => !Object.is(draft[key], savedDraft[key])).length;
    const dirtyCount = prefDirty + serviceDirty;
    const save = async () => {
      if (savingRef.current) return;
      savingRef.current = true;
      setSaving(true);
      setNote("");
      setSaveResult(null);
      let result = { ok: true, total: 0, failures: [] };
      let localWrite = false;
      try {
        const run = serviceApi.current?.save;
        if (typeof run === "function") result = await run() ?? result;
        const manualPacing = pacingPromptPending() && pacingTouched.current;
        const patch = manualPacing ? { ...draft, pacingChoice: "manual" } : draft;
        localWrite = true;
        const next = saveSettings(patch);
        if (manualPacing) trace("pacing:choice manual");
        pacingTouched.current = false;
        setDraft(next);
        setSavedDraft(next);
        appBus.emit(BUS.skinChanged);
        appBus.emit(BUS.settingsChanged);
        if (result.total > 0 || result.ok) {
          setSaveResult(result);
        }
        if (result.failures.length === 0) {
          setHint("");
          setNote(t("已保存", "Saved"));
          setTimeout(() => setNote(""), 1600);
        }
      } catch (error51) {
        if (localWrite) {
          const failures = [...Array.isArray(result.failures) ? result.failures : [], t("本机设置", "Local settings")];
          setSaveResult({ ok: false, total: Math.max(1, (Number(result.total) || 0) + 1), failures });
          pacingWriteFailed();
        } else {
          result = { ok: false, total: Math.max(1, result.total ?? 0), failures: [t("语音服务", "Speech service")] };
          setSaveResult(result);
          setHint("");
        }
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    };
    const statusLine = computeStatus({
      dirty: dirtyCount,
      saveResult,
      readError
    });
    const failureList = Array.isArray(saveResult?.failures) ? saveResult.failures : [];
    const saveFailure = failureList.length === 0 ? "" : t(
      `保存失败：${failureList.join("、")}未生效`,
      `Save failed: ${failureList.join(", ")} did not take effect`
    );
    const controls = createControls({ h, draft, set: set2 });
    const hostTheme = () => typeof document !== "undefined" && (document.documentElement?.dataset?.theme === "dark" || /(^|\s)dark(\s|$)/.test(String(document.documentElement?.className ?? ""))) ? "dark" : "light";
    const [theme, setTheme] = React.useState(hostTheme);
    React.useEffect(() => {
      if (typeof MutationObserver !== "function" || typeof document === "undefined") return () => {
      };
      const observer = new MutationObserver(() => setTheme(hostTheme()));
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
      return () => observer.disconnect();
    }, []);
    const tabs = [
      ["service", t("语音服务", "Speech service")],
      ["general", t("通用", "General")],
      ["advanced", t("高级", "Advanced")]
    ];
    const tabButton = ([id, label]) => h("button", {
      key: id,
      type: "button",
      className: "sp-tab",
      role: "tab",
      "aria-selected": String(tab === id),
      onClick: () => setTab(id)
    }, label);
    return h(
      "div",
      {
        className: "sp vg-set",
        "data-dir": "a",
        "data-theme": theme,
        style: { width: "100%", maxWidth: 610, margin: "0 auto", boxSizing: "border-box" },
        role: "region",
        "aria-label": t(VOICE_WORKSPACE_TITLE, "Voice channel")
      },
      h(
        "header",
        { className: "sp-head" },
        h("h2", { className: "sp-title" }, t(VOICE_WORKSPACE_TITLE, "Voice channel")),
        h(
          "span",
          { className: "sp-status", "data-state": statusLine.state, role: "status" },
          note || statusLine.text
        ),
        h(
          "div",
          { className: "sp-save" },
          h("button", { type: "button", className: "sp-btn primary", disabled: saving, onClick: () => void save() }, saving ? t("保存中…", "Saving…") : t("保存", "Save"))
        )
      ),
      saveFailure ? h("p", {
        className: "sp-hint sp-save-failure",
        role: "status",
        "aria-live": "polite"
      }, saveFailure) : null,
      hint ? h("p", { className: "sp-hint", role: "status" }, hint) : null,
      h(
        "nav",
        { className: "sp-tabs", role: "tablist", "aria-label": t("设置分组", "Settings groups") },
        ...tabs.map(tabButton)
      ),
      h(
        "div",
        { className: "sp-body" },
        // Top of the settings page, above every tab: the two values it
        // changes live in different tabs, so the prompt must not hide in one.
        pacingPending ? h(
          "section",
          { className: "sp-card sp-prompt", role: "note", "aria-label": t("新节奏提示", "New pacing") },
          h(
            "div",
            { className: "sp-prompt-main" },
            h("span", { className: "sp-prompt-mark", "aria-hidden": "true" }),
            h(
              "div",
              null,
              h("b", null, t("新节奏可用：续说约 0.9 秒 + 第一句完整再读", "New pacing available: about 0.9 s to keep talking, and read the first sentence in full")),
              h(
                "p",
                null,
                t("你之前保存的是旧默认值（断句静音 400 ms、第一句开口字符 10）。要换成新默认吗？", "You saved the old defaults (end-of-speech silence 400 ms, first-chunk characters 10). Switch to the new defaults?"),
                h("b", null, t("只改这两项，其他设置不动。", "Only these two change; everything else stays."))
              )
            )
          ),
          h(
            "div",
            { className: "sp-prompt-actions" },
            h("button", { type: "button", className: "sp-btn primary", disabled: saving, onClick: useNewPacing }, t("使用新节奏", "Use the new pacing")),
            h("button", { type: "button", className: "sp-btn", disabled: saving, onClick: keepMyPacing }, t("保留我的设置", "Keep my settings")),
            h("span", { className: "sp-prompt-note" }, t("不选就保持现在的值", "Leave it to keep your values"))
          )
        ) : null,
        // The speech card owns the service half of this page: it registers
        // its save action here, reports dirty/changed/credential state, and
        // asks the page to show notes. All five are required — without them
        // 保存 never reaches the service, the dirty count stays 0 and the
        // header would claim success for a save that did not happen.
        h(
          "div",
          { key: "service-pane", "data-pane": "service", style: tab === "service" ? null : { display: "none" } },
          tab === "service" ? h(cards.speech, {
            key: "service",
            api: serviceApi.current,
            onSaved: setSaveResult,
            onDirtyChange: setServiceDirty,
            onCredentialState: setCredentialState,
            onLoadState: (state) => setReadError(state?.status === "unknown"),
            onHint: setHint,
            callObserver,
            saving,
            isSaving: () => savingRef.current
          }) : null
        ),
        tab === "general" ? h(
          "div",
          { className: "vg-set" },
          h(cards.params, { key: "params", controls, draft, set: set2 }),
          h(cards.vad, { key: "vad", controls, draft, set: set2 }),
          h(cards.device, { key: "device", controls, draft, set: set2, status, microphones })
        ) : null,
        tab === "advanced" ? h(
          "div",
          { className: "vg-set" },
          h(cards.advanced, { key: "advanced", controls, draft, set: set2 }),
          h(
            "div",
            { className: "vg-set-actions" },
            h("button", {
              type: "button",
              className: "vg-set-btn",
              onClick: () => {
                setDraft({ ...DEFAULT_SETTINGS });
                setNote(t("已恢复默认，点保存生效", "Defaults restored — save to apply"));
              }
            }, t("恢复默认", "Restore defaults"))
          )
        ) : null
      )
    );
  };
}

// src/speech/preview.js
function isProvider(value) {
  return value === "deepseek" || value === "doubao";
}
function providerName(value) {
  if (value === "deepseek") return "DeepSeek";
  if (value === "doubao") return t("豆包", "Doubao");
  return "";
}
function failureReasonText(reason) {
  switch (reason) {
    case "rejected":
      return t(
        "服务商拒绝了这次合成：凭据被拒，或额度不可用。",
        "The provider rejected this synthesis: the credentials were rejected or the quota is unavailable."
      );
    case "first-timeout":
      return t("合成超时：15 秒内没有返回音频。", "Synthesis timed out: no audio returned within 15 seconds.");
    case "next-timeout":
      return t("合成超时：后续音频未在 15 秒内返回。", "Synthesis timed out: more audio did not arrive within 15 seconds.");
    case "decode":
      return t(
        "音频无法播放：解码失败，或系统输出设备不可用。",
        "The audio could not be played: decoding failed or no output device is available."
      );
    case "blocked":
      return t("音频无法播放：系统阻止了播放。", "The audio could not be played: the system blocked playback.");
    case "interrupted":
      return t("音频无法播放：系统中断了播放。", "The audio could not be played: the system interrupted playback.");
    case "output-timeout":
      return t(
        "音频无法播放：输出未在预期时间内结束。",
        "The audio could not be played: playback did not finish within the expected time."
      );
    case "network":
      return t(
        "网络失败：无法连接语音服务，请检查网络后再试。",
        "Network failure: could not reach the speech service. Check your connection and try again."
      );
    case "provider-timeout":
      return t("合成超时：语音服务没有及时返回。", "Synthesis timed out: the speech service did not respond in time.");
    case "protocol":
      return t("服务返回异常。", "The service returned an unexpected response.");
    case "invalid-request":
      return t(
        "请求被拒绝：当前测试短句或语音设置不受支持。",
        "The request was rejected: the test sentence or saved voice settings are not supported."
      );
    case "missing-credentials":
      return t(
        "未配置语音凭据，请先在下方配置后再试听。",
        "Speech credentials are not configured; add them below before trying again."
      );
    case "not-ready":
      return t(
        "语音服务还没就绪，重启应用或检查插件。",
        "The speech service is not ready. Restart the app or check the plugin."
      );
    case "no-audio":
      return t("语音服务没有返回音频，请再试一次。", "The speech service returned no audio. Try again.");
    default:
      return t("服务返回异常。", "The service returned an unexpected response.");
  }
}
var REAL_CLOCK = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id)
};
function createVoicePreview(options = {}) {
  const getSpeech = options.getSpeech ?? (() => null);
  const getCredentials = options.getCredentials ?? (() => null);
  const callObserver = options.callObserver ?? null;
  const clock = options.clock ?? REAL_CLOCK;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : VOICE_TEST_TIMEOUT_MS;
  const createAudioContext = options.createAudioContext ?? (() => new globalThis.AudioContext());
  const canStart = options.canStart ?? (() => true);
  let state = {
    load: "loading",
    provider: "",
    catalog: null,
    credentials: null,
    readError: false,
    phase: "idle",
    runProvider: "",
    reason: "",
    callActive: false
  };
  const listeners = /* @__PURE__ */ new Set();
  let disposed = false;
  let activeRun = null;
  let runSeq = 0;
  let refreshSeq = 0;
  let callUnsubscribe = null;
  function emit(patch) {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
      }
    }
  }
  function clearTimer(timer) {
    if (timer === null || timer === void 0) return;
    try {
      clock.clearTimeout(timer);
    } catch {
    }
  }
  function applyReadOutcome(outcome) {
    if (outcome.status === "unknown") {
      emit({
        load: "unknown",
        readError: true,
        provider: "",
        catalog: null,
        credentials: null
      });
      return;
    }
    emit({
      load: outcome.status,
      readError: false,
      provider: outcome.provider,
      catalog: outcome.catalog,
      credentials: outcome.credentials
    });
  }
  async function readReadiness({ signal = null, deadline = clock.now() + timeoutMs } = {}) {
    if (disposed) return { status: "unknown" };
    const controller = new AbortController();
    if (signal?.aborted) return { status: "unknown" };
    let gateReject = () => {
    };
    const gate = new Promise((_resolve, reject) => {
      gateReject = reject;
    });
    const abort = () => {
      try {
        controller.abort();
      } catch {
      }
      gateReject(new Error("preflight stopped"));
    };
    signal?.addEventListener?.("abort", abort, { once: true });
    const timer = clock.setTimeout(abort, Math.max(0, deadline - clock.now()));
    try {
      const speech = getSpeech();
      if (!speech || typeof speech.catalog !== "function") return { status: "unknown" };
      const raw = await Promise.race([speech.catalog(controller.signal), gate]);
      if (controller.signal.aborted) return { status: "unknown" };
      const catalog = raw && typeof raw === "object" && "ok" in raw ? raw.ok === true ? raw.value : null : raw;
      if (!catalog || typeof catalog !== "object") return { status: "unknown" };
      const provider = catalog.ttsProvider;
      if (!isProvider(provider)) return { status: "unknown" };
      const refs = catalog.credentialRefs;
      if (!refs || typeof refs !== "object") return { status: "unknown" };
      const names = ["apiKey", "appId", "accessToken", "deepseekApiKey"];
      for (const name of names) {
        if (typeof refs[name] !== "string" || refs[name].trim() === "") return { status: "unknown" };
      }
      const credentialsApi = getCredentials();
      if (!credentialsApi || typeof credentialsApi.describe !== "function") return { status: "unknown" };
      const uniqueRefs = [...new Set(names.map((name) => refs[name]))];
      const response = await Promise.race([credentialsApi.describe(uniqueRefs), gate]);
      if (controller.signal.aborted) return { status: "unknown" };
      if (!response || response.ok !== true || !response.value || typeof response.value !== "object") {
        return { status: "unknown" };
      }
      for (const ref of uniqueRefs) {
        const info = response.value[ref];
        if (!info || typeof info.configured !== "boolean") return { status: "unknown" };
      }
      const configured = (ref) => response.value[ref].configured === true;
      const credentials = Object.fromEntries(names.map((name) => [
        name,
        { ref: refs[name], configured: configured(refs[name]) }
      ]));
      const usable = provider === "deepseek" ? configured(refs.deepseekApiKey) : configured(refs.apiKey) || configured(refs.appId) && configured(refs.accessToken);
      return {
        status: usable ? "ready" : "unconfigured",
        provider,
        catalog,
        credentials,
        speech
      };
    } catch {
      return { status: "unknown" };
    } finally {
      clearTimer(timer);
      signal?.removeEventListener?.("abort", abort);
    }
  }
  async function refresh() {
    if (disposed) return state;
    const seq = ++refreshSeq;
    if (state.load !== "loading") emit({ load: "loading" });
    const outcome = await readReadiness({ deadline: clock.now() + timeoutMs });
    if (disposed || seq !== refreshSeq) return state;
    applyReadOutcome(outcome);
    return state;
  }
  function cleanupRun(run, { stopSources = true, abort = true } = {}) {
    run.stopping = true;
    clearTimer(run.firstTimer);
    clearTimer(run.gapTimer);
    clearTimer(run.endTimer);
    run.firstTimer = null;
    run.gapTimer = null;
    run.endTimer = null;
    if (run.context) {
      try {
        run.context.removeEventListener?.("statechange", run.onStateChange);
      } catch {
      }
    }
    for (const source of run.sources) {
      try {
        source.onended = null;
      } catch {
      }
      if (stopSources) {
        try {
          source.stop();
        } catch {
        }
      }
    }
    try {
      run.gain?.disconnect?.();
    } catch {
    }
    if (run.context) {
      try {
        const closing = run.context.close?.();
        if (closing && typeof closing.catch === "function") closing.catch(() => {
        });
      } catch {
      }
    }
    if (abort) {
      try {
        run.ac.abort();
      } catch {
      }
    }
    if (run.iterator) {
      try {
        const closing = run.iterator.return?.();
        if (closing && typeof closing.catch === "function") closing.catch(() => {
        });
      } catch {
      }
    }
  }
  function failRun(run, reason) {
    if (activeRun !== run || run.finished) return;
    run.finished = true;
    const provider = run.provider;
    cleanupRun(run, { stopSources: true });
    activeRun = null;
    emit({ phase: "failed", runProvider: provider, reason });
  }
  function failFromError(run, error51) {
    const { code, details } = failureParts(error51);
    const detailProvider = details?.provider;
    if (isProvider(detailProvider)) {
      if (run.provider === "") run.provider = detailProvider;
      else if (run.provider !== detailProvider) {
        failRun(run, "protocol");
        return;
      }
    }
    const value = String(code ?? "");
    let reason = "unknown";
    if (value.includes("missing-credentials")) reason = "missing-credentials";
    else if (value.includes("invalid-request")) reason = "invalid-request";
    else if (value.includes("not-mounted") || value.includes("not-ready")) reason = "not-ready";
    else if (value.includes("provider-failed")) {
      const why = details?.reason;
      if (why === "rejected") reason = "rejected";
      else if (why === "network") reason = "network";
      else if (why === "timeout") reason = "provider-timeout";
      else if (why === "protocol") reason = "protocol";
      else reason = "unknown";
    }
    failRun(run, reason);
  }
  function armGapTimer(run) {
    clearTimer(run.gapTimer);
    run.gapTimer = clock.setTimeout(() => {
      run.gapTimer = null;
      if (activeRun !== run || run.finished || run.streamDone) return;
      if (run.started) failRun(run, "next-timeout");
      else if (run.receivedAnyAudio) failRun(run, "blocked");
      else failRun(run, "first-timeout");
    }, timeoutMs);
  }
  function armEndTimer(run) {
    clearTimer(run.endTimer);
    const now = Number(run.context?.currentTime);
    const remaining = Number.isFinite(now) ? Math.max(0, run.cursor - now) : 0;
    run.endTimer = clock.setTimeout(() => {
      run.endTimer = null;
      if (activeRun === run && !run.finished) failRun(run, "output-timeout");
    }, Math.max(0, remaining * 1e3) + timeoutMs);
  }
  function onSourceEnded(run, source) {
    if (activeRun !== run || run.finished) return;
    if (run.lastSource !== source) return;
    run.lastEnded = true;
    if (run.streamDone) {
      clearTimer(run.endTimer);
      run.endTimer = null;
      settleCompleted(run);
    }
  }
  function settleCompleted(run) {
    if (activeRun !== run || run.finished) return;
    if (!run.streamDone || !run.scheduledAny || !run.lastEnded) return;
    if (!run.context || run.context.state !== "running") {
      failRun(run, "interrupted");
      return;
    }
    run.finished = true;
    const provider = run.provider;
    cleanupRun(run, { stopSources: false, abort: false });
    activeRun = null;
    emit({ phase: "done", runProvider: provider, reason: "" });
  }
  async function handleChunk(run, chunk) {
    if (activeRun !== run || run.finished) return;
    if (chunk === null || typeof chunk !== "object") {
      failRun(run, "decode");
      return;
    }
    const audio = chunk.audio;
    if (audio === "") return;
    if (typeof audio !== "string") {
      failRun(run, "decode");
      return;
    }
    if (chunk.provider !== void 0) {
      if (!isProvider(chunk.provider)) {
        failRun(run, "protocol");
        return;
      }
      if (run.provider === "") {
        run.provider = chunk.provider;
        emit({ runProvider: run.provider });
      } else if (run.provider !== chunk.provider) {
        failRun(run, "protocol");
        return;
      }
    }
    const rate = chunk.sampleRate;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
      failRun(run, "decode");
      return;
    }
    let bytes;
    try {
      bytes = bytesOf(audio);
    } catch {
      failRun(run, "decode");
      return;
    }
    if (bytes.length === 0 || bytes.length % 2 !== 0) {
      failRun(run, "decode");
      return;
    }
    let samples;
    try {
      samples = floatOfPcm16(bytes);
    } catch {
      failRun(run, "decode");
      return;
    }
    if (samples.length === 0) {
      failRun(run, "decode");
      return;
    }
    run.receivedAnyAudio = true;
    if (!run.context || run.contextError) {
      failRun(run, "blocked");
      return;
    }
    if (run.resumeFailed) {
      failRun(run, "blocked");
      return;
    }
    if (run.resume) {
      try {
        await run.resume;
      } catch {
        failRun(run, "blocked");
        return;
      }
    }
    if (activeRun !== run || run.finished) return;
    const context = run.context;
    if (context.state !== "running") {
      failRun(run, "blocked");
      return;
    }
    let source = null;
    try {
      const buffer = context.createBuffer(1, samples.length, rate);
      if (typeof buffer.copyToChannel === "function") buffer.copyToChannel(samples, 0);
      else if (typeof buffer.getChannelData === "function") buffer.getChannelData(0).set(samples);
      else throw new Error("no buffer write");
      const duration3 = Number(buffer.duration);
      if (!Number.isFinite(duration3) || duration3 < 0) throw new Error("bad duration");
      source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(run.gain);
      const currentTime = Number(context.currentTime);
      if (!Number.isFinite(currentTime)) throw new Error("bad clock");
      const startAt = Math.max(currentTime + 0.02, run.cursor);
      run.lastEnded = false;
      run.lastSource = source;
      run.sources.add(source);
      source.onended = () => onSourceEnded(run, source);
      source.start(startAt);
      run.cursor = startAt + duration3;
    } catch {
      if (source) {
        try {
          source.onended = null;
        } catch {
        }
        try {
          run.sources.delete(source);
        } catch {
        }
      }
      failRun(run, "decode");
      return;
    }
    run.scheduledAny = true;
    if (!run.started) {
      run.started = true;
      clearTimer(run.firstTimer);
      run.firstTimer = null;
      emit({ phase: "playing" });
    }
    armGapTimer(run);
  }
  async function consumeRun(run, response) {
    let stream;
    try {
      const value = await response;
      stream = value && typeof value === "object" && "ok" in value ? value.ok === true ? value.value : (() => {
        const failure = value.error ?? {};
        const error51 = new Error(String(failure.code ?? "remote failure"));
        error51.code = failure.code;
        error51.details = failure.details ?? failure.data ?? {};
        throw error51;
      })() : value;
    } catch (error51) {
      if (activeRun === run) failFromError(run, error51);
      return;
    }
    if (activeRun !== run) return;
    if (stream === null || stream === void 0 || typeof stream[Symbol.asyncIterator] !== "function") {
      failRun(run, "protocol");
      return;
    }
    run.iterator = stream[Symbol.asyncIterator]();
    for (; ; ) {
      let step;
      try {
        step = await run.iterator.next();
      } catch (error51) {
        if (activeRun === run) failFromError(run, error51);
        return;
      }
      if (activeRun !== run) return;
      if (step.done) break;
      await handleChunk(run, step.value);
      if (activeRun !== run) return;
    }
    if (activeRun !== run || run.finished) return;
    run.streamDone = true;
    clearTimer(run.gapTimer);
    run.gapTimer = null;
    if (!run.scheduledAny) {
      failRun(run, "no-audio");
      return;
    }
    if (!run.context || run.context.state !== "running") {
      failRun(run, "interrupted");
      return;
    }
    if (run.lastEnded) settleCompleted(run);
    else armEndTimer(run);
  }
  async function waitForPlayableContext(run, deadline) {
    if (activeRun !== run || run.finished) return false;
    if (!run.context || run.contextError || run.resumeFailed) return false;
    if (run.context.state === "running") return true;
    if (!run.resume) return false;
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = clock.setTimeout(() => resolve("timeout"), Math.max(0, deadline - clock.now()));
    });
    try {
      const outcome = await Promise.race([
        run.resume.then(() => "resolved", () => "rejected"),
        timeout
      ]);
      if (activeRun !== run || run.finished) return false;
      if (outcome === "rejected") {
        run.resumeFailed = true;
        return false;
      }
      if (outcome === "timeout") return false;
      return run.resumeFailed !== true && run.context?.state === "running";
    } finally {
      clearTimer(timer);
    }
  }
  async function start2() {
    if (disposed || state.callActive || activeRun !== null) return false;
    if (state.phase === "idle" && state.load !== "ready") return false;
    try {
      if (canStart() === false) return false;
    } catch {
      return false;
    }
    const run = {
      id: ++runSeq,
      ac: new AbortController(),
      context: null,
      gain: null,
      resume: null,
      resumeFailed: false,
      contextError: false,
      firstTimer: null,
      gapTimer: null,
      endTimer: null,
      cursor: 0,
      sources: /* @__PURE__ */ new Set(),
      lastSource: null,
      lastEnded: false,
      scheduledAny: false,
      started: false,
      receivedAnyAudio: false,
      streamDone: false,
      requested: false,
      finished: false,
      stopping: false,
      provider: "",
      iterator: null,
      onStateChange: null
    };
    activeRun = run;
    emit({ phase: "preparing", runProvider: "", reason: "" });
    const clickedAt = clock.now();
    const deadline = clickedAt + timeoutMs;
    try {
      const context = createAudioContext();
      if (!context || typeof context.createBuffer !== "function" || typeof context.createBufferSource !== "function") throw new Error("no AudioContext");
      run.context = context;
      run.gain = context.createGain();
      if (run.gain?.gain) run.gain.gain.value = 1;
      run.gain.connect(context.destination);
      run.onStateChange = () => {
        if (activeRun !== run || run.finished || context.state === "running") return;
        if (run.started) failRun(run, "interrupted");
        else if (run.requested) failRun(run, "blocked");
      };
      context.addEventListener?.("statechange", run.onStateChange);
      if (typeof context.resume === "function") {
        try {
          run.resume = Promise.resolve(context.resume());
          run.resume.catch(() => {
            run.resumeFailed = true;
            if (activeRun === run && run.requested) failRun(run, "blocked");
          });
        } catch {
          run.resumeFailed = true;
        }
      }
    } catch {
      run.contextError = true;
    }
    const seq = ++refreshSeq;
    const outcome = await readReadiness({ signal: run.ac.signal, deadline });
    if (activeRun !== run) return false;
    if (outcome.status !== "ready") {
      if (seq === refreshSeq) applyReadOutcome(outcome);
      run.finished = true;
      cleanupRun(run, { stopSources: true });
      activeRun = null;
      emit({ phase: "idle", runProvider: "", reason: "" });
      return false;
    }
    if (seq === refreshSeq) applyReadOutcome(outcome);
    if (clock.now() >= deadline) {
      if (seq === refreshSeq) applyReadOutcome({ status: "unknown" });
      run.finished = true;
      cleanupRun(run, { stopSources: true });
      activeRun = null;
      emit({ phase: "idle", runProvider: "", reason: "" });
      return false;
    }
    if (!await waitForPlayableContext(run, deadline)) {
      if (activeRun !== run) return false;
      failRun(run, "blocked");
      return false;
    }
    if (activeRun !== run) return false;
    if (clock.now() >= deadline) {
      failRun(run, "blocked");
      return false;
    }
    const speech = outcome.speech ?? getSpeech();
    let response;
    try {
      if (!speech || typeof speech.synthesize !== "function") {
        failRun(run, "not-ready");
        return true;
      }
      run.requested = true;
      response = speech.synthesize({ text: VOICE_TEST_TEXT }, run.ac.signal);
    } catch (error51) {
      failFromError(run, error51);
      return true;
    }
    if (activeRun !== run || run.finished) return true;
    run.firstTimer = clock.setTimeout(() => {
      run.firstTimer = null;
      if (activeRun !== run || run.finished) return;
      if (run.receivedAnyAudio) failRun(run, "blocked");
      else failRun(run, "first-timeout");
    }, Math.max(0, deadline - clock.now()));
    void consumeRun(run, response);
    return true;
  }
  function cancelRun() {
    if (!activeRun) return false;
    const run = activeRun;
    run.finished = true;
    cleanupRun(run, { stopSources: true });
    activeRun = null;
    if (state.phase === "preparing" || state.phase === "playing") {
      emit({ phase: "idle", runProvider: "", reason: "" });
    }
    return true;
  }
  function clearResult() {
    if (activeRun) cancelRun();
    if (state.phase === "idle" && state.runProvider === "" && state.reason === "") return;
    emit({ phase: "idle", runProvider: "", reason: "" });
  }
  function applyCallActive(active) {
    const next = Boolean(active);
    if (next === state.callActive) return;
    if (next) {
      if (activeRun) cancelRun();
      emit({ callActive: true, phase: "idle", runProvider: "", reason: "" });
    } else {
      emit({ callActive: false });
      void refresh();
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      callUnsubscribe?.();
    } catch {
    }
    callUnsubscribe = null;
    if (activeRun) {
      const run = activeRun;
      run.finished = true;
      cleanupRun(run, { stopSources: true });
      activeRun = null;
    }
    listeners.clear();
  }
  try {
    state = { ...state, callActive: callObserver?.isActive?.() === true };
  } catch {
  }
  try {
    callUnsubscribe = callObserver?.subscribe?.(applyCallActive) ?? null;
  } catch {
  }
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    start: start2,
    cancelRun,
    clearResult,
    setCallActive: applyCallActive,
    dispose
  };
}

// src/ui/settings/cards/speech.js
function previewView(snapshot, { dirty = false, saving = false, busy = false } = {}) {
  const saved = providerName(snapshot.provider);
  const actual = providerName(snapshot.runProvider);
  let kind = "idle";
  let icon2 = "dot";
  let button = t("试听声音", "Play a test voice");
  let main = "";
  let sub = "";
  let disabled = false;
  if (snapshot.callActive) {
    kind = "call";
    icon2 = "phone";
    disabled = true;
    main = t("通话中不可试听，挂断后再试", "Preview is unavailable during a call. Hang up and try again.");
    if (saved !== "") sub = t("当前生效服务商：", "Current provider: ") + saved;
  } else if (snapshot.phase === "preparing") {
    kind = "preparing";
    icon2 = "spin";
    button = t("正在准备…", "Preparing…");
    disabled = true;
    main = t("正在准备声音…", "Preparing the voice…");
    if (actual !== "") main += ` · ${t("服务商：", "Provider: ")}${actual}`;
  } else if (snapshot.phase === "playing") {
    kind = "playing";
    icon2 = "bars";
    button = t("正在播放…", "Playing…");
    disabled = true;
    main = t("正在播放…", "Playing…");
    if (actual !== "") main += ` · ${t("服务商：", "Provider: ")}${actual}`;
  } else if (snapshot.phase === "done") {
    kind = "done";
    icon2 = "check";
    main = t("已播放完成", "Playback complete");
    if (actual !== "") main += ` · ${t("服务商：", "Provider: ")}${actual}`;
    sub = t("没听到？检查系统音量和输出设备", "Didn't hear it? Check your system volume and output device.");
  } else if (snapshot.phase === "failed") {
    kind = "fail";
    icon2 = "alert";
    button = t("重试", "Retry");
    main = t("播放失败", "Playback failed");
    if (actual !== "") main += ` · ${t("服务商：", "Provider: ")}${actual}`;
    sub = failureReasonText(snapshot.reason);
  } else if (snapshot.load === "unconfigured") {
    kind = "unconfigured";
    icon2 = "info";
    disabled = true;
    main = t(
      "未配置可用于合成的凭据，先在下方配置后再试听",
      "No usable speech synthesis credentials. Configure them below and try again."
    );
    if (saved !== "") sub = `${t("当前生效服务商：", "Current provider: ")}${saved} · ${t("不会发起请求", "no request will be made")}`;
  } else if (snapshot.load === "unknown") {
    kind = "unconfigured";
    icon2 = "info";
    disabled = true;
    main = t(
      "无法确认可用的语音合成配置，请检查语音服务后再试听",
      "Could not confirm a usable speech synthesis configuration. Check the speech service and try again."
    );
  } else if (snapshot.load === "loading") {
    kind = "idle";
    icon2 = "dot";
    disabled = true;
    main = t("尚未试听", "Not tried yet");
  } else {
    kind = "idle";
    icon2 = "dot";
    main = saved === "" ? t("尚未试听", "Not tried yet") : `${t("尚未试听", "Not tried yet")} · ${t("当前生效服务商：", "Current provider: ")}${saved}`;
  }
  let notice = "";
  if (dirty && (kind === "idle" || kind === "done" || kind === "fail")) {
    notice = saved === "" ? t(
      "有未保存的修改：本次试听仍按已保存的配置进行，保存后才会使用新配置。",
      "Unsaved changes: this preview still uses the saved configuration; save to use the new settings."
    ) : t(
      `有未保存的修改：本次试听仍按已保存的配置（${saved}）进行，保存后才会使用新配置。`,
      `Unsaved changes: this preview still uses the saved configuration (${saved}); save to use the new settings.`
    );
  }
  if (saving || busy) disabled = true;
  const subExtra = kind === "fail" && snapshot.reason === "rejected" ? t("检查下方合成凭据后再试。", "Check the synthesis credentials below and try again.") : "";
  return { kind, icon: icon2, button, disabled, main, sub, notice, subExtra };
}
function createSpeechCard({ h, React, ctx, remoteService: remoteService2, speechOf }) {
  const svgProps = {
    className: "icon",
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
    focusable: "false",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round"
  };
  const checkGlyph = () => h(
    "svg",
    svgProps,
    h("path", { d: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" }),
    h("path", { d: "M9 12l2 2l4 -4" })
  );
  const alertGlyph = () => h(
    "svg",
    svgProps,
    h("path", { d: "M12 9v4" }),
    h("path", { d: "M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0" }),
    h("path", { d: "M12 16h.01" })
  );
  const infoGlyph = () => h(
    "svg",
    svgProps,
    h("path", { d: "M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0" }),
    h("path", { d: "M12 9h.01" }),
    h("path", { d: "M11 12h1v4h1" })
  );
  const phoneGlyph = () => h(
    "svg",
    svgProps,
    h("path", { d: "M5 4h4l2 5l-2.5 1.5a11 11 0 0 0 5 5l1.5 -2.5l5 2v4a2 2 0 0 1 -2 2a16 16 0 0 1 -15 -15a2 2 0 0 1 2 -2" })
  );
  const statusGlyph = (icon2) => {
    if (icon2 === "spin") return h("span", { className: "vt-spin" });
    if (icon2 === "bars") return h("span", { className: "vt-bars" }, h("i"), h("i"), h("i"));
    if (icon2 === "check") return checkGlyph();
    if (icon2 === "alert") return alertGlyph();
    if (icon2 === "info") return infoGlyph();
    if (icon2 === "phone") return phoneGlyph();
    return h("span", { className: "vt-dot" });
  };
  return function VoiceServiceSettings(props = {}) {
    const previewRef = React.useRef(null);
    const busyRef = React.useRef(false);
    const synthesisDirtyRef = React.useRef(false);
    if (previewRef.current === null) {
      previewRef.current = createVoicePreview({
        getSpeech: () => speechOf() ?? remoteService2(ctx, "voiceSpeech"),
        getCredentials: () => ctx.remote?.credentials,
        callObserver: props.callObserver,
        canStart: () => busyRef.current === false && props.isSaving?.() !== true,
        createAudioContext: props.createAudioContext,
        timeoutMs: props.timeoutMs
      });
    }
    const preview = previewRef.current;
    const [snapshot, setSnapshot] = React.useState(() => preview.getSnapshot());
    const [formState, setFormState] = React.useState(null);
    const [providers, setProviders] = React.useState({ asrProvider: "", ttsProvider: "" });
    const [draft, setDraft] = React.useState({ apiKey: "", appId: "", accessToken: "" });
    const [failure, setFailure] = React.useState("");
    const [note, setNote] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [dirtyCount, setDirtyCount] = React.useState(0);
    const formRef = React.useRef(null);
    const adoptSavedForm = (currentSnapshot = preview.getSnapshot(), resetProviders = true) => {
      const catalog2 = currentSnapshot.catalog;
      const defaults = {
        asrProvider: catalog2?.asrProvider ?? "deepseek",
        ttsProvider: catalog2?.ttsProvider ?? "deepseek"
      };
      const forms = ctx.get?.("configForms");
      let saved = null;
      let snapshotValue = null;
      if (forms && catalog2?.settingsNamespace) {
        const form = forms.get?.(catalog2.settingsNamespace) ?? null;
        formRef.current = form;
        try {
          snapshotValue = form?.getSnapshot?.() ?? null;
        } catch {
          snapshotValue = null;
        }
        setFormState(snapshotValue);
        if (snapshotValue?.status === "ready" && snapshotValue.value) {
          saved = {
            asrProvider: snapshotValue.value.asrProvider ?? defaults.asrProvider,
            ttsProvider: snapshotValue.value.ttsProvider ?? defaults.ttsProvider,
            speaker: snapshotValue.value.speaker ?? catalog2.voice?.speaker ?? ""
          };
        }
      } else {
        setFormState(null);
      }
      if (resetProviders) setProviders(saved ?? defaults);
    };
    const adoptSavedFormBaseline = () => {
      const form = formRef.current;
      if (!form?.getSnapshot) return;
      const formSnapshot = form.getSnapshot();
      if (formSnapshot) setFormState(formSnapshot);
    };
    React.useEffect(() => {
      let alive = true;
      const unsubscribe = preview.subscribe(() => {
        if (alive) setSnapshot(preview.getSnapshot());
      });
      void preview.refresh().then((current) => {
        if (alive && current?.catalog) adoptSavedForm(current, true);
      });
      return () => {
        alive = false;
        unsubscribe();
        preview.dispose();
      };
    }, []);
    React.useEffect(() => {
      props.onLoadState?.({ status: snapshot.load });
      if (snapshot.load === "ready") props.onCredentialState?.("configured");
      else if (snapshot.load === "unconfigured") props.onCredentialState?.("missing");
      else if (snapshot.load === "unknown") props.onCredentialState?.("unknown");
    }, [snapshot.load]);
    const catalog = snapshot.catalog;
    const credentials = snapshot.credentials;
    const deepseek = credentials === null ? null : credentials.deepseekApiKey?.configured === true;
    const apiKeyConfigured = credentials?.apiKey?.configured === true;
    const deepseekCredentialRef = typeof catalog?.credentialRefs?.deepseekApiKey === "string" && catalog.credentialRefs.deepseekApiKey.trim() !== "" ? catalog.credentialRefs.deepseekApiKey : "";
    const savedFormValue = formState?.status === "ready" ? formState.value : null;
    const savedAsrProvider = savedFormValue?.asrProvider ?? catalog?.asrProvider ?? "";
    const savedTtsProvider = savedFormValue?.ttsProvider ?? snapshot.provider ?? "";
    const synthesisDirty = savedTtsProvider !== "" && providers.ttsProvider !== savedTtsProvider || Boolean(draft.apiKey || draft.appId || draft.accessToken);
    synthesisDirtyRef.current = synthesisDirty;
    const save = async () => {
      if (busyRef.current) return { ok: true, total: 0, failures: [] };
      const invalidatingPreview = synthesisDirtyRef.current;
      busyRef.current = true;
      setBusy(true);
      setNote("");
      setFailure("");
      if (invalidatingPreview) preview.cancelRun();
      const failures = [];
      const savedDraft = { apiKey: "", appId: "", accessToken: "" };
      let total = 0;
      const failedKeys = [];
      let providerSaved = false;
      let providerOutcome = "none";
      const chosen = { asrProvider: providers.asrProvider, ttsProvider: providers.ttsProvider };
      try {
        const remote = ctx.remote;
        const refs = catalog?.credentialRefs;
        const entries = [];
        if (draft.apiKey) entries.push(["apiKey", refs?.apiKey, draft.apiKey]);
        if (draft.appId) entries.push(["appId", refs?.appId, draft.appId]);
        if (draft.accessToken) entries.push(["accessToken", refs?.accessToken, draft.accessToken]);
        const credentialLabels = {
          apiKey: t("豆包 API Key", "Doubao API key"),
          appId: t("App ID", "App ID"),
          accessToken: t("Access Token", "Access Token")
        };
        for (const [key, ref, value] of entries) {
          total += 1;
          if (!ref || !remote?.credentials?.set) {
            failures.push(credentialLabels[key]);
            failedKeys.push(key);
            continue;
          }
          try {
            await remote.credentials.set(ref, value);
            savedDraft[key] = "";
          } catch {
            failures.push(credentialLabels[key]);
            failedKeys.push(key);
          }
        }
        const changed = chosen.asrProvider !== savedAsrProvider || chosen.ttsProvider !== savedTtsProvider;
        if (changed) {
          total += 1;
          const form = formRef.current;
          let formSnapshot = null;
          try {
            formSnapshot = form?.getSnapshot?.() ?? null;
          } catch {
          }
          const writable = Boolean(form && typeof form.mutate === "function") && formSnapshot?.status === "ready" && typeof formSnapshot?.revision === "number" && formSnapshot.writable !== false;
          if (!writable) {
            failures.push(t("厂商", "provider"));
            providerOutcome = "blocked";
          } else {
            try {
              const ops = [];
              if (chosen.asrProvider !== savedAsrProvider) {
                ops.push({ op: "set", path: ["asrProvider"], value: chosen.asrProvider });
              }
              if (chosen.ttsProvider !== savedTtsProvider) {
                ops.push({ op: "set", path: ["ttsProvider"], value: chosen.ttsProvider });
              }
              const accepted = await form.mutate(ops);
              if (accepted === true) {
                providerSaved = true;
                providerOutcome = "accepted";
              } else {
                failures.push(t("厂商", "provider"));
                providerOutcome = "rejected";
              }
            } catch {
              failures.push(t("厂商", "provider"));
              providerOutcome = "error";
            }
          }
        }
        setDraft((current) => ({
          apiKey: failedKeys.includes("apiKey") ? current.apiKey : savedDraft.apiKey,
          appId: failedKeys.includes("appId") ? current.appId : savedDraft.appId,
          accessToken: failedKeys.includes("accessToken") ? current.accessToken : savedDraft.accessToken
        }));
        if (failures.length === 0) {
          setNote(t("已应用", "Applied"));
          setTimeout(() => setNote(""), 1600);
        }
        if (invalidatingPreview) preview.clearResult();
        await preview.refresh();
        const refreshed = preview.getSnapshot();
        if (providerSaved || failures.length === 0) {
          if (refreshed?.catalog) adoptSavedForm(refreshed, false);
          else if (providerSaved) adoptSavedFormBaseline();
        } else if (providerOutcome === "rejected") {
          adoptSavedFormBaseline();
        }
        const result = { ok: failures.length === 0, total, failures };
        props.onSaved?.(result);
        return result;
      } catch {
        setFailure(t(
          "保存失败：无法写入语音服务设置，请重试。",
          "Save failed: the speech service settings could not be written. Try again."
        ));
        if (invalidatingPreview) preview.clearResult();
        try {
          await preview.refresh();
        } catch {
        }
        const result = { ok: false, total: Math.max(1, total), failures: [t("语音服务", "Speech service")] };
        props.onSaved?.(result);
        return result;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    };
    const provider = (key, label) => h(
      "div",
      { className: "sp-seg", role: "group", "aria-label": label },
      h("button", {
        type: "button",
        "aria-pressed": String(providers[key] === "doubao"),
        onClick: () => setProviders({ ...providers, [key]: "doubao" })
      }, t("豆包", "Doubao")),
      h("button", {
        type: "button",
        "aria-pressed": String(providers[key] === "deepseek"),
        onClick: () => setProviders({ ...providers, [key]: "deepseek" })
      }, "DeepSeek")
    );
    const credential = (key, label, nowConfigured) => h("input", {
      key,
      type: "password",
      className: "sp-input",
      value: draft[key],
      autoComplete: "off",
      placeholder: nowConfigured ? t("已配置（留空保留）", "Configured (leave empty to keep)") : t("未填写", "Not configured"),
      onChange: (event) => setDraft({ ...draft, [key]: event.target.value })
    });
    React.useEffect(() => {
      const providerChanges = (providers.asrProvider !== savedAsrProvider ? 1 : 0) + (providers.ttsProvider !== savedTtsProvider ? 1 : 0);
      const credentialChanges = [draft.apiKey, draft.appId, draft.accessToken].filter(Boolean).length;
      const count = providerChanges + credentialChanges;
      setDirtyCount(count);
      props.onDirtyChange?.(count);
    });
    React.useEffect(() => {
      if (props.api) props.api.save = save;
    });
    const view = previewView(snapshot, { dirty: synthesisDirty, saving: Boolean(props.saving), busy });
    return h(
      "div",
      { style: { display: "grid", gap: 12 } },
      // Card 1: voice preview (the old self-check card, reworked in place).
      h(
        "div",
        { className: "vt-shell" },
        h(
          "section",
          { className: "sp-card vt-card" },
          h(
            "div",
            { className: "sp-card-head" },
            h("h3", null, t("语音测试", "Voice test")),
            h("span", { className: "sp-card-note" }, t("固定短句 · 不读会话", "Fixed sentence · no conversation"))
          ),
          h(
            "div",
            { className: "sp-check vt-body" },
            h(
              "div",
              { className: "sp-check-head vt-head" },
              h(
                "div",
                { className: "sp-check-copy" },
                h(
                  "p",
                  null,
                  t("播放一句测试语音，不用开麦。", "Play a test sentence without opening the microphone."),
                  h("br"),
                  t(
                    "每次试听会发起一次语音合成请求，费用按服务商规则计算。",
                    "Each preview makes one speech synthesis request; provider billing rules apply."
                  )
                )
              ),
              h("button", {
                type: "button",
                className: "sp-btn primary vt-btn",
                disabled: view.disabled,
                onClick: () => {
                  void preview.start();
                }
              }, view.button)
            ),
            view.notice ? h("div", { className: "vt-notice", role: "note" }, infoGlyph(), h("p", null, view.notice)) : null,
            h(
              "div",
              {
                className: "vt-status",
                "data-kind": view.kind,
                role: "status",
                "aria-live": "polite"
              },
              h("span", { className: "vt-ic", "aria-hidden": "true" }, statusGlyph(view.icon)),
              h(
                "div",
                { className: "vt-main" },
                h("span", { className: "vt-text" }, view.main),
                view.sub ? h(
                  "p",
                  { className: "vt-sub" },
                  view.sub,
                  view.subExtra ? h("span", { className: "vt-sub-more" }, view.subExtra) : null
                ) : null
              )
            )
          )
        )
      ),
      // Card 2: providers and credentials (unchanged).
      h(
        "section",
        { className: "sp-card" },
        h(
          "div",
          { className: "sp-card-head" },
          h("h3", null, t("语音服务商与凭据", "Providers and credentials")),
          h("span", { className: "sp-card-note" }, t("凭据存在宿主凭据库", "Stored by the Host"))
        ),
        failure ? h("div", { className: "sp-error" }, failure) : null,
        h(
          "div",
          { className: "sp-row" },
          h("span", { className: "sp-key" }, t("识别", "Recognition")),
          h("div", { className: "sp-ctl" }, provider("asrProvider", t("识别", "Recognition"))),
          h("span", { className: "sp-val" }, "控制台 API Key · ", h("span", { className: "sp-tag", "data-ok": String(apiKeyConfigured) }, apiKeyConfigured ? t("已配置", "Configured") : t("未配置", "Not configured")))
        ),
        h(
          "div",
          { className: "sp-row" },
          h("span", { className: "sp-key" }, t("合成", "Synthesis")),
          h("div", { className: "sp-ctl" }, provider("ttsProvider", t("合成", "Synthesis"))),
          h("span", { className: "sp-val" }, "控制台 API Key · ", h("span", { className: "sp-tag", "data-ok": String(apiKeyConfigured) }, apiKeyConfigured ? t("已配置", "Configured") : t("未配置", "Not configured")))
        ),
        h(
          "div",
          { className: "sp-row" },
          h("span", { className: "sp-key" }, t("豆包 API Key", "Doubao API key")),
          h("div", { className: "sp-ctl" }, credential("apiKey", "apiKey", apiKeyConfigured))
        ),
        h(
          "div",
          { className: "sp-row" },
          h("span", { className: "sp-key" }, t("DeepSeek 凭据", "DeepSeek credentials")),
          h(
            "div",
            { className: "sp-ctl" },
            h(
              "span",
              { className: "sp-tag", "data-ok": String(deepseek === true) },
              deepseek === null ? t("未知", "Unknown") : deepseek ? t("已配置", "Configured") : t("未配置", "Not configured")
            )
          ),
          h(
            "span",
            { className: "sp-val" },
            "Key 来自 Harness 设置 · ",
            h("a", {
              className: "sp-link",
              href: "#",
              title: deepseekCredentialRef ? t(
                `Harness 设置 → 凭据 → ${deepseekCredentialRef}`,
                `Harness settings → Credentials → ${deepseekCredentialRef}`
              ) : t("Harness 设置 → 凭据", "Harness settings → Credentials"),
              onClick: (event) => {
                event.preventDefault();
                if (deepseekCredentialRef === "") {
                  props.onHint?.(t(
                    "去 Harness 设置 → 凭据查看 DeepSeek 凭据。",
                    "Open Harness settings → Credentials to find the DeepSeek credential."
                  ));
                  return;
                }
                try {
                  void globalThis.navigator?.clipboard?.writeText?.(deepseekCredentialRef);
                  props.onHint?.(t(
                    `已复制 ${deepseekCredentialRef}，去 Harness 设置 → 凭据粘贴。`,
                    `Copied ${deepseekCredentialRef}; paste it under Harness settings → Credentials.`
                  ));
                } catch {
                  props.onHint?.(t(
                    `去 Harness 设置 → 凭据，填入 ${deepseekCredentialRef}。`,
                    `Open Harness settings → Credentials and fill ${deepseekCredentialRef}.`
                  ));
                }
              }
            }, t("去设置", "Settings"))
          )
        ),
        h(
          "div",
          { className: "sp-row", style: { alignItems: "flex-start" } },
          h("span", { className: "sp-key" }, t("使用旧版凭据", "Legacy credentials")),
          h(
            "div",
            { className: "sp-ctl", style: { flexDirection: "column", alignItems: "stretch" } },
            h(
              "details",
              { className: "sp-more" },
              h(
                "summary",
                { tabIndex: 0, title: t("点击展开旧版凭据", "Click to expand legacy credentials") },
                t("App ID + Access Token", "App ID + Access Token")
              ),
              h(
                "div",
                { className: "sp-more-body" },
                credential("appId", "appId", credentials?.appId?.configured === true),
                credential("accessToken", "accessToken", credentials?.accessToken?.configured === true)
              )
            )
          )
        ),
        h(
          "div",
          { className: "sp-row" },
          h("span", { className: "sp-key" }, t("没有 Key？", "No key?")),
          h(
            "div",
            { className: "sp-ctl" },
            h(
              "a",
              { className: "sp-link", href: "https://console.volcengine.com/speech/service/8", target: "_blank", rel: "noreferrer" },
              t("去豆包控制台开通 →", "Open the Doubao console →")
            )
          )
        ),
        h(
          "div",
          { className: "sp-foot" },
          h(
            "span",
            { className: "sp-hint" },
            t(
              "凭据存在宿主凭据库，不会回显；外观、快捷键、音量这些偏好存在本机浏览器。",
              "Credentials live in the Host store and are never echoed; preferences live in this browser."
            )
          ),
          note ? h("span", { className: "sp-val" }, note) : null
        )
      )
    );
  };
}

// src/ui/settings/cards/params.js
function createParamsCard({ h }) {
  return function ParamsCard({ controls, draft, set: set2, status, microphones }) {
    const { row, skinSegment, toggle, range } = controls;
    return h(
      "section",
      { className: "vg-set-card" },
      h(
        "div",
        { className: "vg-set-card-head" },
        `${t("通话参数", "Call preferences")} · ${vgRelease}`,
        h("span", { className: "sub" }, t("存在本机浏览器", "Stored in this browser"))
      ),
      row(
        "skin",
        t("外观皮肤", "Skin"),
        null,
        skinSegment(draft, set2),
        null
      ),
      row(
        "composerEntry",
        t("对话里的电话按钮", "Phone button in conversations"),
        t("输入框右侧，替代原语音通话插件", "Composer toolbar; replaces the voice-call plugin"),
        toggle("composerEntry"),
        draft.composerEntry !== false ? t("开", "On") : t("关", "Off")
      ),
      row(
        "hotkey",
        t("快捷键", "Shortcut"),
        t("开始 / 挂断", "Start / hang up"),
        h("input", {
          type: "text",
          className: "vg-set-input",
          value: draft.hotkey,
          placeholder: "Alt+V",
          onChange: (event) => set2("hotkey", event.target.value)
        })
      ),
      row(
        "volume",
        t("播放音量", "Playback volume"),
        null,
        range("volume", { min: 0, max: 1, step: 0.05 }),
        `${Math.round(Number(draft.volume ?? 1) * 100)}%`
      ),
      row(
        "autoMuteWhileThinking",
        t("AI 工作时自动静音", "Auto-mute while the agent works"),
        t("思考、跑工具时关麦", "Muted while thinking or running tools"),
        toggle("autoMuteWhileThinking"),
        draft.autoMuteWhileThinking !== false ? t("开", "On") : t("关", "Off")
      )
    );
  };
}

// src/ui/settings/cards/vad.js
function createVadCard({ h }) {
  return function VadCard({ controls, draft, set: set2, status, microphones }) {
    const { row, numberInput } = controls;
    return h(
      "section",
      { className: "vg-set-card" },
      h("div", { className: "vg-set-card-head" }, t("断句与打断", "Turn taking")),
      row(
        "silenceMs",
        t("断句静音", "End-of-speech silence"),
        t("停多久算说完", "How long a pause counts as done"),
        numberInput("silenceMs", { min: 300, max: 4e3, step: 50 }),
        t("范围 300–4000", "Range 300–4000"),
        { unit: "ms", className: "pacing-row" }
      ),
      row(
        "prefillSilenceMs",
        t("预识别静音", "Speculative recognition"),
        t("0 = 关闭", "0 = off"),
        numberInput("prefillSilenceMs", { min: 0, max: 1e3, step: 50 }),
        `${draft.prefillSilenceMs} ms`
      ),
      row(
        "fillerDelayMs",
        t("慢回复垫音", "Slow-reply filler"),
        t("0 = 关闭", "0 = off"),
        numberInput("fillerDelayMs", { min: 0, max: 5e3, step: 100 }),
        `${draft.fillerDelayMs} ms`
      ),
      row(
        "threshold",
        t("收音阈值", "Microphone threshold"),
        t("越小越灵敏", "Lower = more sensitive"),
        numberInput("threshold", { min: 2e-3, max: 0.2, step: 2e-3 }),
        null
      )
    );
  };
}

// src/ui/settings/cards/device.js
function createDeviceCard({ h }) {
  return function DeviceCard({ controls, draft, set: set2, status, microphones }) {
    const { row, select, segment, range } = controls;
    return h(
      "section",
      { className: "vg-set-card" },
      h("div", { className: "vg-set-card-head" }, t("设备与声音", "Device and voice")),
      row(
        "inputDevice",
        t("麦克风", "Microphone"),
        null,
        select("inputDevice", [
          h("option", { key: "", value: "" }, t("系统默认", "System default")),
          ...microphones.map((device) => h(
            "option",
            { key: device.deviceId, value: device.deviceId },
            device.label || t("未命名设备", "Unnamed device")
          ))
        ])
      ),
      row(
        "speaker",
        t("音色", "Voice"),
        null,
        select("speaker", [
          h("option", { key: "", value: "" }, t("跟随语音服务设置", "Use the speech plugin setting")),
          ...(status?.catalog?.voices ?? []).map((voice) => h(
            "option",
            { key: voice.speaker, value: voice.speaker },
            `${voice.name} · ${voice.speaker}`
          ))
        ])
      ),
      row(
        "style",
        t("语气", "Style"),
        null,
        segment("style", [["natural", t("自然", "Natural")], ["gentle", t("温和", "Gentle")], ["lively", t("活泼", "Lively")]])
      ),
      row(
        "speechRate",
        t("语速", "Speech rate"),
        t("-50 ~ 100", "-50 to 100"),
        range("speechRate", { min: -50, max: 100, step: 5 }),
        String(draft.speechRate)
      ),
      row(
        "pitch",
        t("音调", "Pitch"),
        t("-12 ~ 12", "-12 to 12"),
        range("pitch", { min: -12, max: 12, step: 1 }),
        String(draft.pitch)
      )
    );
  };
}

// src/ui/settings/cards/advanced.js
function createAdvancedCard({ h }) {
  return function AdvancedCard({ controls, draft, set: set2, status, microphones }) {
    const { row, numberInput, select } = controls;
    return h(
      "section",
      { className: "vg-set-card" },
      h(
        "details",
        { className: "vg-set-details", style: { borderTop: 0 } },
        h("summary", null, t("高级设置", "Advanced")),
        row(
          "sessionTitle",
          t("会话名前缀", "Session title prefix"),
          null,
          h("input", {
            type: "text",
            className: "vg-set-input",
            value: draft.sessionTitle,
            onChange: (event) => set2("sessionTitle", event.target.value)
          })
        ),
        row(
          "agentPreset",
          t("会话预设", "Agent preset"),
          t("空 = 默认", "blank = default"),
          h("input", {
            type: "text",
            className: "vg-set-input",
            value: draft.agentPreset,
            placeholder: "voice",
            onChange: (event) => set2("agentPreset", event.target.value)
          })
        ),
        row(
          "minSpeechMs",
          t("最短说话", "Minimum speech"),
          null,
          numberInput("minSpeechMs", { min: 0, max: 2e3, step: 50 }),
          `${draft.minSpeechMs} ms`
        ),
        row(
          "maxUtteranceMs",
          t("最长一句", "Max utterance"),
          null,
          numberInput("maxUtteranceMs", { min: 1e3, max: 15e3, step: 500 }),
          `${draft.maxUtteranceMs} ms`
        ),
        row(
          "maxSpokenSentences",
          t("念多少", "How much to speak"),
          null,
          h(
            "select",
            {
              className: "vg-set-select",
              value: String(draft.maxSpokenSentences ?? 0),
              onChange: (event) => set2("maxSpokenSentences", Number(event.target.value))
            },
            h("option", { value: "0" }, t("全部念完", "Read the whole reply")),
            ...[1, 2, 3, 4, 5, 6].map((count) => h(
              "option",
              { key: count, value: String(count) },
              t(`只念前 ${count} 句`, `Only the first ${count} sentence${count === 1 ? "" : "s"}`)
            ))
          )
        ),
        row(
          "maxChars",
          t("单句最长字符", "Max characters per sentence"),
          null,
          numberInput("maxChars", { min: 60, max: 2e3, step: 20 }),
          t("字", "chars")
        ),
        row(
          "firstChunkChars",
          t("第一句开口字符", "First-chunk characters"),
          t("0 = 等完整句（句号、问号、感叹号…）", "0 = wait for a full sentence (period, question mark, exclamation mark…)"),
          numberInput("firstChunkChars", { min: 0, max: 80, step: 2 }),
          "0–80",
          { unit: t("字", "chars"), className: "pacing-row" }
        )
      )
    );
  };
}

// src/session/generation.js
function createGeneration() {
  let current = 0;
  const tokenOf = (value) => ({
    value,
    /** @returns {boolean} whether the call has ended or restarted since. */
    isStale() {
      return value !== current;
    }
  });
  return {
    /** Start a new call identity; every older token becomes stale. */
    next() {
      current += 1;
      return tokenOf(current);
    },
    /** Token for work that belongs to the call already running. */
    currentToken() {
      return tokenOf(current);
    },
    /**
     * Token for a raw generation captured outside this object.
     *
     * Kept for callers (the frozen pipeline test) that pass the old numeric
     * generation into `openSession()`.
     * @param {number} value - raw generation.
     * @returns {{value: number, isStale: () => boolean}} token.
     */
    tokenOf(value) {
      return tokenOf(value);
    },
    /** @returns {number} the raw generation, for diagnostics. */
    get value() {
      return current;
    }
  };
}

// src/session/lifecycle.js
async function stop(channel, keepState, keepSession) {
  channel.generation.next();
  try {
    channel.asrAbort?.abort();
  } catch {
  }
  channel.asrAbort = null;
  channel.recording = false;
  channel.utterance = [];
  channel.preroll = [];
  channel.dropSpeculation("stop");
  channel.cutSpeech();
  channel.muted = false;
  channel.closeTurn();
  channel.turnTail = Promise.resolve();
  channel.turnRelease = null;
  channel.interrupted = false;
  channel.submitTail = Promise.resolve();
  for (const controller of channel.primeControllers) {
    try {
      controller.abort();
    } catch {
    }
  }
  channel.primeControllers.clear();
  if (channel.watchdog !== null) {
    clearTimeout(channel.watchdog);
    channel.watchdog = null;
  }
  if (channel.settleTimer !== null) {
    clearInterval(channel.settleTimer);
    channel.settleTimer = null;
  }
  channel.stopCallClock();
  channel.stopWaitClock();
  channel.clearFiller();
  channel.fillerJob = null;
  channel.closePresence();
  channel.stream?.getTracks().forEach((track) => track.stop());
  channel.stream = null;
  if (channel.processor !== null) {
    channel.processor.onaudioprocess = null;
    try {
      channel.processor.disconnect();
    } catch {
    }
    channel.processor = null;
  }
  if (channel.source !== null) {
    try {
      channel.source.disconnect();
    } catch {
    }
    channel.source = null;
  }
  if (channel.sink != null) {
    try {
      channel.sink.disconnect();
    } catch {
    }
    channel.sink = null;
  }
  channel.speaker?.dispose();
  channel.speaker = null;
  if (!keepSession) {
    if (channel.titleSummary !== "" && channel.binding !== null && channel.targetSessionId === null) {
      try {
        await Promise.race([
          channel.binding.session.rename(sessionTitleForNow(channel)),
          new Promise((resolve) => setTimeout(resolve, 800))
        ]);
      } catch {
      }
    }
    if (channel.unsubscribeWindow !== null) {
      channel.unsubscribeWindow();
      channel.unsubscribeWindow = null;
    }
    if (channel.reference !== null) {
      try {
        channel.reference.release();
      } catch {
      }
      channel.reference = null;
    }
    channel.binding = null;
    channel.sessionPromise = null;
  }
  channel.awaiting = false;
  channel.replyText = "";
  channel.pending = "";
  channel.speculation = null;
  if (keepState) return;
  channel.endAgentWork();
  channel.update({ phase: "idle", level: 0, error: null, activity: "", agentActive: false, agentMs: 0 });
}
async function resolveVoiceWorkspace(channel) {
  if (channel.voiceWorkspaceId !== null) return channel.voiceWorkspaceId;
  let list = null;
  try {
    const workspaces = channel.ctx.get?.("workspaces") ?? channel.ctx.workspaces ?? null;
    list = workspaces?.list ?? null;
  } catch {
    list = null;
  }
  if (list === null || typeof list.getSnapshot !== "function") {
    trace("workspace:unavailable");
    return null;
  }
  const deadline = Date.now() + 2500;
  for (; ; ) {
    const snapshot = list.getSnapshot();
    if (snapshot?.phase === "ready") {
      const items = Array.isArray(snapshot.items) ? snapshot.items : [];
      const found = items.find((item) => item.title === VOICE_WORKSPACE_TITLE) ?? items.find((item) => String(item.path ?? "").endsWith(`/${VOICE_WORKSPACE_TITLE}`));
      if (found) {
        channel.voiceWorkspaceId = found.workspaceId;
        trace("workspace:found");
        return found.workspaceId;
      }
      trace("workspace:missing");
      return null;
    }
    if (Date.now() >= deadline) {
      trace("workspace:pending");
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
}
function titleStamp(channel) {
  if (channel.sessionStamp) return channel.sessionStamp;
  const now = /* @__PURE__ */ new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}
function sessionTitleForNow(channel, summary = "") {
  const base = channel.settings?.sessionTitle || t(VOICE_WORKSPACE_TITLE, "Voice channel");
  const topic = String(summary || channel.titleSummary || base).replace(/\s+/g, " ").trim();
  return `${titleStamp(channel)} · ${topic}`;
}
function topicFromUtterance(channel, text) {
  let value = String(text ?? "").replace(/[。！？!?，,、；;：:\s]+/g, " ").trim();
  value = value.replace(/^(嗯|啊|哦|喂|你好|那个|就是|麻烦)[\s,，]*/u, "").trim();
  if (value === "") return "";
  const chars = Array.from(value);
  return chars.length > 22 ? `${chars.slice(0, 22).join("").trim()}…` : value;
}
function titleFromUtterance(channel, text) {
  if (channel.titleSummary !== "" || channel.binding === null) return;
  const summary = channel.topicFromUtterance(text);
  if (summary === "") return;
  channel.titleSummary = summary;
  channel.voiceSessionTitle = channel.sessionTitleForNow();
  try {
    void channel.binding.session.rename(channel.voiceSessionTitle).catch(() => {
    });
  } catch {
  }
}
async function openSession(channel, token = channel.generation.currentToken()) {
  const sessions = channel.ctx.sessions;
  const stale = () => token.isStale();
  if (channel.targetSessionId !== null) {
    await channel.attachSession(channel.targetSessionId, token);
    return;
  }
  const preset = channel.settings?.agentPreset || "";
  const workspaceId = await channel.resolveVoiceWorkspace();
  if (stale()) return;
  const target = workspaceId === null ? {} : { workspaceId };
  let id;
  if (preset) {
    try {
      id = await sessions.create({ ...target, agentPreset: preset });
    } catch (error51) {
      trace(`session:preset-unsupported ${String(error51?.code ?? error51?.message ?? error51).slice(0, 120)}`);
      channel.update({ presetMissing: true });
      id = await sessions.create(target);
    }
  } else {
    id = await sessions.create(target);
  }
  if (stale()) return;
  await channel.attachSession(id, token, true);
}
async function attachSession(channel, id, token, rename = false) {
  const sessions = channel.ctx.sessions;
  let reference = null;
  try {
    reference = sessions.retain(id, { source: "voice-global" });
    await reference.ready;
  } catch (error51) {
    trace(`session:retain-failed ${String(error51?.code ?? error51?.message ?? error51).slice(0, 120)}`);
    reference = null;
  }
  if (token.isStale() || reference === null || !reference.binding) {
    if (reference !== null) {
      try {
        reference.release();
      } catch {
      }
    }
    if (!token.isStale()) {
      trace("session:no-binding");
      throw new Error(t("语音会话没有就绪，请点重试", "The voice session did not become ready; retry"));
    }
    return;
  }
  if (rename) {
    channel.sessionStamp = channel.titleStamp();
    channel.titleSummary = "";
    channel.voiceSessionTitle = channel.sessionTitleForNow();
    try {
      await reference.binding.session.rename(channel.voiceSessionTitle);
    } catch {
    }
    if (token.isStale()) {
      try {
        reference.release();
      } catch {
      }
      return;
    }
  }
  channel.reference = reference;
  channel.binding = reference.binding;
  await channel.openPresence(id);
  if (token.isStale()) {
    channel.closePresence();
    channel.binding = null;
    if (channel.reference !== null) {
      try {
        channel.reference.release();
      } catch {
      }
      channel.reference = null;
    }
    return;
  }
  channel.update({ sessionId: id });
  channel.unsubscribeWindow = channel.binding.eventSource.subscribe(() => {
    channel.onEventWindow();
  });
}
function openSessionOnce(channel, token = channel.generation.currentToken()) {
  if (channel.sessionPromise === null) {
    channel.sessionPromise = channel.openSession(token).catch((error51) => {
      channel.sessionPromise = null;
      throw error51;
    });
  }
  return channel.sessionPromise;
}
async function start(channel, options = {}) {
  if (channel.state.phase !== "idle" && channel.state.phase !== "error") return;
  const token = channel.generation.next();
  channel.targetSessionId = typeof options.selfSessionId === "string" && options.selfSessionId !== "" ? options.selfSessionId : null;
  channel.settings = loadSettings();
  channel.endpoint.reset();
  channel.calibrateUntil = 0;
  channel.micMuted = false;
  channel.autoMuted = false;
  channel.autoMuteOverride = false;
  channel.speakerMuted = false;
  channel.unmutedVolume = Number(channel.settings.volume) || 1;
  channel.speaker = new Speaker(channel.unmutedVolume);
  channel.speaker.onIdle = () => channel.settlePlayback();
  channel.fillerPhrase = null;
  channel.lastFillerAt = 0;
  channel.turnIndex = 0;
  channel.ttsFailureReported = false;
  channel.sessionStamp = "";
  channel.titleSummary = "";
  channel.update({
    phase: "starting",
    error: null,
    userText: "",
    assistantText: "",
    recording: false,
    stage: "",
    waitedMs: 0,
    activity: "",
    agentActive: false,
    agentMs: 0,
    firstResponseMs: 0,
    latency: null,
    micMuted: false,
    autoMuted: false,
    speakerMuted: false,
    speakingKind: ""
  });
  try {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(t("这个界面拿不到麦克风：请用桌面端或 HTTPS 打开", "Microphone unavailable: use the desktop app or an HTTPS origin"));
    }
    await channel.openMicrophone();
  } catch (error51) {
    const name = error51 instanceof Error ? error51.name : "";
    const friendly = name === "NotAllowedError" ? new Error(t(
      "麦克风没有授权：打开「系统设置 → 隐私与安全性 → 麦克风」，勾选 DeepSeek Harness，然后点重试",
      "Microphone not allowed: enable DeepSeek Harness under System Settings → Privacy & Security → Microphone, then retry"
    )) : name === "NotFoundError" || name === "OverconstrainedError" ? new Error(t(
      "没找到可用的麦克风：检查设备连接，或在设置 → 语音频道里换成系统默认",
      "No microphone found: check the device, or pick System default under Settings → Voice channel"
    )) : error51;
    channel.report("microphone", friendly);
    await channel.stop(true, channel.binding !== null);
    return;
  }
  if (token.isStale()) {
    channel.stream?.getTracks().forEach((track) => track.stop());
    channel.stream = null;
    return;
  }
  channel.calibrateUntil = Date.now() + CALIBRATION_MS;
  channel.startCallClock();
  channel.update({ phase: "listening" });
  const speechLeg = (async () => {
    const speech = channel.speech() ?? await channel.waitForSpeech(3e3);
    if (speech === null) {
      const error51 = new Error(t(
        "等了 3 秒仍没有语音服务。到设置 → 插件确认语音频道已启用，再重试这次通话。",
        "No speech service appeared after 3 s. In Settings → Plugins, make sure the voice channel is enabled, then retry the call."
      ));
      error51.code = "speech-not-mounted";
      error51.details = { stage: "speech", waitedMs: 3e3 };
      throw error51;
    }
    let next;
    try {
      next = unwrap(await speech.catalog(new AbortController().signal));
    } catch (error51) {
      const failure = error51 instanceof Error ? error51 : new Error(String(error51));
      failure.details = { ...failure.details ?? failure.data ?? {}, at: "catalog" };
      throw failure;
    }
    channel.catalog = next;
    return speech;
  })();
  const sessionLeg = channel.openSessionOnce(token);
  sessionLeg.catch(() => {
  });
  try {
    await speechLeg;
  } catch (error51) {
    if (token.isStale()) return;
    channel.report("speech", error51);
    await channel.stop(true, false);
    return;
  }
  if (token.isStale()) return;
  channel.fillerPhrase = channel.pickFillerPhrase();
  void channel.primePhrase(channel.fillerText());
  try {
    await sessionLeg;
  } catch (error51) {
    if (token.isStale()) return;
    channel.report("session", error51);
    await channel.stop(true, false);
  }
}
function report(channel, stage, error51) {
  console.error(`[voice-global] ${stage} failed`, error51);
  const failure = describeFailure(stage, error51);
  if (failure === null) return;
  channel.update({ phase: "error", error: failure });
}

// src/speech/filler.js
async function primePhrase(channel, text) {
  const speech = channel.speech();
  if (speech === null) return;
  const key = channel.phraseKey(text);
  if (audioCache.has(key)) return;
  const controller = new AbortController();
  channel.primeControllers.add(controller);
  const timeout = setTimeout(() => controller.abort(), 15e3);
  const chunks = [];
  try {
    const stream = unwrap(speech.synthesize(channel.synthesisRequest(text), controller.signal));
    for await (const chunk of stream) {
      if (chunk?.audio) chunks.push(chunk);
    }
    if (chunks.length > 0) {
      rememberPhrase(key, chunks);
      trace("speech:primed");
    }
  } catch {
  } finally {
    clearTimeout(timeout);
    channel.primeControllers.delete(controller);
  }
}
function fillerPhrases(channel) {
  return [
    t("嗯，我看一下。", "Mm, let me look."),
    t("稍等，我看一下。", "One moment, let me look."),
    t("好，我想想。", "Okay, let me think.")
  ];
}
function pickFillerPhrase(channel) {
  const phrases = channel.fillerPhrases();
  const phrase = phrases[channel.fillerCursor % phrases.length];
  channel.fillerCursor += 1;
  return phrase;
}
function fillerText(channel) {
  return channel.fillerPhrase ?? channel.fillerPhrases()[0];
}
function armFiller(channel) {
  channel.clearFiller();
  const settings = channel.settings ?? loadSettings();
  const delay = Number(settings.fillerDelayMs ?? 1500);
  if (!(delay > 0)) return;
  channel.fillerTimer = setTimeout(() => {
    channel.fillerTimer = null;
    if (!channel.awaiting || channel.replyText !== "" || channel.muted) return;
    if (channel.turnIndex > 1) return;
    if (Date.now() - channel.lastFillerAt < FILLER_MIN_INTERVAL_MS) return;
    channel.lastFillerAt = Date.now();
    trace("filler:sent");
    void channel.speak(channel.fillerText(), "filler");
  }, delay);
}
function clearFiller(channel) {
  if (channel.fillerTimer !== null) {
    clearTimeout(channel.fillerTimer);
    channel.fillerTimer = null;
  }
  const job = channel.fillerJob;
  channel.fillerJob = null;
  if (job === null) return;
  job.done = true;
  job.chunks = [];
  try {
    job.controller.abort();
  } catch {
  }
  channel.speaker?.stopTag(job.tag);
  if (channel.speaker !== null && channel.speaker !== void 0) syncAudioState(channel);
  const index = channel.jobs.indexOf(job);
  if (index >= 0) channel.jobs.splice(index, 1);
  channel.wakeJob(job);
  job.resolve?.();
  trace("filler:cut");
}

// src/session/presence.js
function openPresence(channel, sessionId) {
  const service = personalHolder.service ?? remoteService(channel.ctx, "personalAgent");
  if (!service || typeof service.call !== "function" || !sessionId) return;
  channel.closePresence();
  const abort = new AbortController();
  channel.presenceAbort = abort;
  try {
    const stream = service.call(sessionId, abort.signal);
    channel.presenceStream = stream;
    const ready = Promise.withResolvers();
    void (async () => {
      try {
        for await (const _ of stream) ready.resolve();
      } catch {
      } finally {
        ready.resolve();
      }
    })();
    trace("presence:open");
    return Promise.race([
      ready.promise,
      new Promise((resolve) => setTimeout(resolve, 2e3))
    ]);
  } catch (error51) {
    trace(`presence:failed ${String(error51?.message ?? error51).slice(0, 80)}`);
  }
}
function closePresence(channel) {
  try {
    channel.presenceStream?.dispose?.();
  } catch {
  }
  try {
    channel.presenceAbort?.abort();
  } catch {
  }
  channel.presenceStream = null;
  channel.presenceAbort = null;
}
function trackAgentEvents(channel, entries) {
  for (const entry of entries ?? []) {
    const event = entry?.event;
    if (!event?.type) continue;
    const key = channel.entryKey(entry);
    if (channel.seenAgentEvents.has(key)) continue;
    channel.seenAgentEvents.add(key);
    if (event.type === "turn/start" || event.type === "step/start") {
      channel.touchAgent();
      channel.setAutoMuted(true);
    } else if (event.type === "tool/call") {
      channel.touchAgent();
      const toolName = String(event.data?.name ?? "");
      if (toolName === "ask_user_question") {
        channel.setAutoMuted(false);
        channel.update({ activity: t("正在等你回答", "Waiting for your answer") });
      } else {
        channel.update({ activity: channel.activityFromTool(toolName, event.data?.arguments) });
      }
    } else if (event.type === "turn/end" || event.type === "turn/failed") {
      channel.endAgentWork();
      channel.update({ activity: "" });
    }
  }
}
function noteToolCall(channel, data) {
  if (!channel.awaiting) return;
  const activity = channel.activityFromTool(String(data?.name ?? ""), data?.arguments);
  channel.update({ activity });
}
function touchAgent(channel) {
  if (channel.agentActive) return;
  channel.agentActive = true;
  channel.agentSince = Date.now();
  channel.agentClock = setInterval(() => {
    channel.update({ agentMs: Date.now() - channel.agentSince });
  }, 500);
  channel.update({ agentActive: true, agentMs: 0 });
  channel.setAutoMuted(true);
}
function endAgentWork(channel) {
  if (channel.agentClock !== null) {
    clearInterval(channel.agentClock);
    channel.agentClock = null;
  }
  if (!channel.agentActive) return;
  channel.agentActive = false;
  channel.autoMuteOverride = false;
  channel.setAutoMuted(false);
  channel.update({ agentActive: false, agentMs: 0 });
}
function activityFromTool(channel, name, rawArguments) {
  let args = null;
  try {
    args = rawArguments ? JSON.parse(rawArguments) : null;
  } catch {
    args = null;
  }
  const path = String(args?.file_path ?? args?.path ?? "");
  const file2 = path === "" ? "" : path.split("/").pop();
  const labels = {
    write: "正在写文件",
    edit: "正在改文件",
    read: "正在读文件",
    bash: "正在执行命令",
    shell: "正在执行命令",
    grep: "正在查找内容",
    glob: "正在查找文件",
    job_output: "正在等任务结果",
    job_kill: "正在停止任务",
    subagent: "正在等子代理",
    wait_agent: "正在等子代理",
    send_message: "正在联系代理",
    ask_user_question: "正在等你回答",
    preview_page: "正在预览页面",
    look_design: "正在检查页面",
    check_design: "正在检查页面",
    read_image: "正在看图",
    todo_write: "正在整理步骤"
  };
  const label = labels[name] ?? "正在处理";
  const text = file2 === "" ? label : `${label} ${file2}`;
  return Array.from(text).length > 26 ? `${Array.from(text).slice(0, 26).join("")}…` : text;
}
function onEventWindow(channel) {
  if (channel.binding === null) return;
  const snapshot = channel.binding.eventSource.getSnapshot();
  const change = snapshot.change;
  if (!change) return;
  channel.trackAgentEvents(change.entries ?? (change.entry ? [change.entry] : []));
  const fold = (entries, settled) => {
    if (!channel.awaiting) return;
    const fresh = (entries ?? []).filter((entry) => {
      const id = channel.entryKey(entry);
      if (channel.seenEntries.has(id)) return false;
      channel.seenEntries.add(id);
      return true;
    });
    channel.consume(fresh, settled);
  };
  if (change.kind === "append") fold(change.entries, false);
  else if (change.kind === "settle-assistant") fold(change.entry ? [change.entry] : [], true);
  else if (change.kind === "replace") fold(change.entries, false);
}
function consume(channel, entries, settled) {
  if (!channel.awaiting) return;
  for (const entry of entries ?? []) {
    if (entry.type === "transient") {
      const chunk = entry.event?.data?.chunk;
      if (!chunk || chunk.type !== "text-delta") continue;
      channel.appendReply(chunk.text, false);
      continue;
    }
    const event = entry.event;
    if (!event) continue;
    if (event.type === "tool/call") {
      channel.noteToolCall(event.data);
      continue;
    }
    if (event.type === "tool/result") continue;
    if (event.type === "assistant/message") {
      if (channel.replyText.trim() === "") {
        const text = channel.assistantTextOf(event);
        if (text) channel.appendReply(text, true);
      }
      channel.flushReply();
      channel.awaiting = false;
      channel.closeTurn();
      channel.stopWaitClock();
      if (channel.watchdog !== null) {
        clearTimeout(channel.watchdog);
        channel.watchdog = null;
      }
      channel.setAutoMuted(false);
      const kind = activeKind(channel);
      const phase = channel.state.phase === "error" ? "error" : kind === "answer" && channel.speaker?.playing ? "speaking" : "listening";
      channel.update({ phase, activity: "" });
    } else if (event.type === "turn/end" || event.type === "turn/failed") {
      channel.clearFiller();
      channel.flushReply();
      channel.closeTurn();
      channel.update({ activity: "" });
    }
  }
  if (settled && channel.speaker?.playing && activeKind(channel) === "answer") channel.enterSpeaking();
}
function appendReply(channel, text, flush) {
  if (String(text).trim() !== "") channel.clearFiller();
  if (!text) return;
  if (channel.turnMarks !== null && channel.turnMarks.promptAt !== void 0 && channel.turnMarks.deltaAt === void 0) {
    channel.turnMarks.deltaAt = Date.now();
  }
  channel.replyText += text;
  channel.pending += text;
  channel.update({ assistantText: channel.replyText });
  channel.flushSentences(flush);
}
function flushSentences(channel, flush) {
  const settings = channel.settings ?? loadSettings();
  const maxChars = Number(settings.maxChars ?? channel.catalog?.maxTextLength ?? DEFAULT_MAX_TEXT);
  const eager = channel.spokenSentences === 0 ? Number(settings.firstChunkChars ?? 0) : 0;
  const { sentences, rest } = channel.splitSentences(channel.pending, flush, maxChars, eager);
  channel.pending = rest;
  const cap = Number(settings.maxSpokenSentences ?? 0);
  const budget = cap > 0 ? cap : Infinity;
  for (const sentence of sentences) {
    const clean = channel.speakableSentence(sentence);
    if (clean === "") continue;
    if (channel.muted) continue;
    if (channel.spokenSentences >= budget) {
      if (!channel.spokenOverflow) {
        channel.spokenOverflow = true;
        channel.update({ truncated: true });
      }
      continue;
    }
    channel.spokenSentences += 1;
    const marks = channel.turnMarks;
    if (marks !== null && marks !== void 0 && marks.sentenceAt === void 0) {
      marks.sentenceAt = Date.now();
      trace(`sentence:first-ready ${Array.from(clean).length}`);
    }
    void channel.speak(clean, "answer");
  }
}
function flushReply(channel) {
  channel.flushSentences(true);
  channel.awaiting = false;
  channel.stopWaitClock();
  if (channel.watchdog !== null) {
    clearTimeout(channel.watchdog);
    channel.watchdog = null;
  }
  if (channel.state.phase === "error") return;
  if (!channel.speaker?.playing && activeKind(channel) === "") channel.update({ phase: "listening" });
}
function markFirstAudio(channel) {
  const marks = channel.turnMarks;
  if (marks === null || marks.audioAt !== void 0) return;
  marks.audioAt = Date.now();
  const total = marks.audioAt - marks.endAt;
  channel.firstResponseMs = total;
  const latency = {
    total,
    asr: marks.asrAt !== void 0 ? Math.max(0, marks.asrAt - marks.endAt) : null,
    model: marks.promptAt !== void 0 && marks.deltaAt !== void 0 ? Math.max(0, marks.deltaAt - marks.promptAt) : null,
    tts: marks.deltaAt !== void 0 ? Math.max(0, marks.audioAt - marks.deltaAt) : null
  };
  trace(`latency:first-audio ${total}ms (asr ${latency.asr ?? "—"} / model ${latency.model ?? "—"} / tts ${latency.tts ?? "—"})`);
  channel.update({ firstResponseMs: total, latency });
}
function scheduleSettle(channel) {
  if (channel.settleTimer !== null) return;
  channel.settleTimer = setInterval(() => {
    channel.settlePlayback();
    if (channel.state.phase !== "speaking" || channel.speaker === null) {
      clearInterval(channel.settleTimer);
      channel.settleTimer = null;
    }
  }, 400);
}
function enterSpeaking(channel) {
  if (channel.autoMuted) channel.setAutoMuted(false);
  channel.update({ phase: "speaking" });
}
function settlePlayback(channel) {
  if (channel.speaker !== null && channel.speaker !== void 0) syncAudioState(channel);
  if (channel.awaiting) return;
  if (channel.speaker?.playing) return;
  if (channel.state.phase === "speaking") channel.update({ phase: "listening" });
}
function startWaitClock(channel) {
  channel.stopWaitClock();
  const startedAt = Date.now();
  channel.waitTimer = setInterval(() => {
    channel.update({ waitedMs: Date.now() - startedAt });
  }, 200);
}
function stopWaitClock(channel) {
  if (channel.waitTimer !== null) {
    clearInterval(channel.waitTimer);
    channel.waitTimer = null;
  }
}
function startCallClock(channel) {
  channel.stopCallClock();
  channel.durationStartedAt = Date.now();
  channel.durationSec = 0;
  channel.update({ duration: 0 });
  channel.durationTimer = setInterval(() => {
    channel.durationSec = Math.floor((Date.now() - channel.durationStartedAt) / 1e3);
    channel.update({ duration: channel.durationSec });
  }, 1e3);
}
function stopCallClock(channel) {
  if (channel.durationTimer !== null) {
    clearInterval(channel.durationTimer);
    channel.durationTimer = null;
  }
}
async function withDeadline(channel, promise2, ms, fallback) {
  let timer = null;
  try {
    return await Promise.race([
      promise2,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      })
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
function acquireSubmit(channel) {
  let release = () => {
  };
  const done = new Promise((resolve) => {
    release = resolve;
  });
  const wait = channel.submitTail;
  channel.submitTail = done;
  return { wait, release };
}
function closeTurn(channel) {
  channel.turnOpen = false;
  if (channel.watchdog !== null) {
    clearTimeout(channel.watchdog);
    channel.watchdog = null;
  }
  const release = channel.turnRelease;
  channel.turnRelease = null;
  if (typeof release === "function") release();
}
function armWatchdog(channel) {
  if (!channel.awaiting) return;
  if (channel.watchdog !== null) clearTimeout(channel.watchdog);
  channel.watchdog = setTimeout(() => {
    channel.awaiting = false;
    channel.closeTurn();
    channel.cutSpeech();
    channel.update({ phase: "listening", error: t("回复超时", "Reply timed out") });
  }, 12e4);
}

// src/speech/asr.js
async function recognize(channel, wavBase64, speculative = null) {
  const token = channel.generation.currentToken();
  const speech = channel.speech();
  if (speech === null) {
    channel.update({ phase: "listening" });
    return;
  }
  channel.update({ phase: "thinking", stage: "transcribing", sentAt: 0, waitedMs: 0 });
  channel.startWaitClock();
  const marks = channel.turnMarks ?? (channel.turnMarks = { endAt: Date.now() });
  const transcription = (async () => {
    let text = "";
    if (speculative !== null) {
      text = await channel.withDeadline(speculative.promise, 1e4, "");
    }
    if (text === "") {
      marks.asrStart = Date.now();
      const controller = new AbortController();
      channel.asrAbort = controller;
      const abort = setTimeout(() => controller.abort(), 12e3);
      try {
        const result = unwrap(await channel.withDeadline(
          speech.transcribe({ wavBase64 }, controller.signal),
          12e3,
          { value: { text: "" } }
        ));
        text = String(result?.text ?? "").trim();
      } finally {
        clearTimeout(abort);
        channel.asrAbort = null;
      }
    }
    marks.asrAt = Date.now();
    return text;
  })();
  transcription.catch(() => {
  });
  if (channel.binding === null) {
    try {
      await channel.openSessionOnce(token);
    } catch (error51) {
      if (token.isStale()) return;
      channel.report("session", error51);
      channel.update({ phase: "listening" });
      return;
    }
    if (token.isStale()) return;
    if (channel.binding === null) {
      channel.update({ phase: "listening" });
      return;
    }
  }
  try {
    const text = await transcription;
    channel.asrAbort = null;
    if (token.isStale()) return;
    if (text === "") {
      channel.update({ phase: "listening" });
      return;
    }
    channel.update({ userText: text, assistantText: "", stage: "queued" });
    channel.titleFromUtterance(text);
    const slot = channel.acquireSubmit();
    try {
      await slot.wait;
      if (token.isStale()) return;
      let turnWait = null;
      const turnTimeout = new Promise((resolve) => {
        turnWait = setTimeout(resolve, 8e3);
      });
      await Promise.race([channel.turnTail, turnTimeout]);
      if (turnWait !== null) clearTimeout(turnWait);
      if (token.isStale()) return;
      channel.closeTurn();
      channel.awaiting = true;
      channel.ttsFailureReported = false;
      channel.muted = false;
      channel.replyText = "";
      channel.pending = "";
      channel.seenEntries = /* @__PURE__ */ new Set();
      channel.spokenSentences = 0;
      channel.spokenOverflow = false;
      channel.update({ truncated: false });
      channel.turnTail = new Promise((resolve) => {
        channel.turnRelease = resolve;
      });
      channel.turnOpen = true;
      const mode = channel.interrupted && channel.awaiting ? "steer" : "queue";
      channel.interrupted = false;
      marks.deltaAt = void 0;
      marks.promptAt = Date.now();
      trace(`prompt:${mode}`);
      channel.update({ stage: "sent", sentAt: Date.now() });
      channel.turnIndex += 1;
      channel.autoMuteOverride = false;
      channel.setAutoMuted(true);
      channel.armFiller();
      await channel.binding.session.prompt([{ type: "text", text }], mode);
      channel.armWatchdog();
    } finally {
      slot.release();
    }
  } catch (error51) {
    channel.asrAbort = null;
    if (token.isStale()) return;
    channel.stopWaitClock();
    channel.awaiting = false;
    channel.turnOpen = false;
    channel.clearFiller();
    channel.closeTurn();
    channel.report("asr", error51);
  }
}
function maybeSpeculate(channel, settings) {
  const prefill = Number(settings.prefillSilenceMs ?? 250);
  if (!(prefill > 0)) return;
  if (channel.speculation !== null) return;
  if (channel.speculationCount >= 2) return;
  if (channel.endpoint.silentMs < prefill) return;
  const voiced = channel.endpoint.elapsedMs - channel.endpoint.silentMs;
  if (voiced < 320) return;
  if (channel.utterance.length === 0) return;
  const speech = channel.speech();
  if (speech === null) return;
  const controller = new AbortController();
  const frames = channel.utterance.slice();
  const startedAt = Date.now();
  const promise2 = (async () => {
    try {
      const result = unwrap(await speech.transcribe({ wavBase64: wavOfFrames(frames, channel.deviceRate || 48e3) }, controller.signal));
      const text = String(result?.text ?? "").trim();
      trace(`asr:speculated ${Date.now() - startedAt}ms ${text ? "hit" : "empty"}`);
      return text;
    } catch {
      return "";
    }
  })();
  channel.speculation = { controller, promise: promise2, startedAt };
  channel.speculationCount += 1;
  trace(`asr:speculate ${Math.round(voiced)}ms`);
}
function dropSpeculation(channel, reason) {
  const speculation = channel.speculation;
  if (speculation === null) return;
  channel.speculation = null;
  try {
    speculation.controller.abort();
  } catch {
  }
  trace(`asr:speculation-drop ${reason}`);
}

// src/audio/capture.js
async function openMicrophone(channel) {
  const settings = channel.settings ?? loadSettings();
  const deviceId = settings.inputDevice;
  const audio = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    ...deviceId ? { deviceId: { exact: deviceId } } : {}
  };
  const stream = await navigator.mediaDevices.getUserMedia({ audio });
  channel.stream = stream;
  const context = channel.speaker.contextOf();
  channel.deviceRate = context.sampleRate;
  channel.source = context.createMediaStreamSource(stream);
  channel.analyser = context.createAnalyser();
  channel.analyser.fftSize = 1024;
  channel.source.connect(channel.analyser);
  const processor = context.createScriptProcessor(2048, 1, 1);
  channel.processor = processor;
  processor.onaudioprocess = (event) => {
    channel.onFrame(event.inputBuffer.getChannelData(0), context.sampleRate);
  };
  const sink = context.createGain();
  sink.gain.value = 0;
  channel.sink = sink;
  channel.source.connect(processor);
  processor.connect(sink);
  sink.connect(context.destination);
}
function onFrame(channel, frame, rate) {
  if (channel.micIsMuted()) {
    if (channel.state.level !== 0) channel.update({ level: 0 });
    return;
  }
  const catalog = channel.catalog ?? {};
  const settings = channel.settings ?? loadSettings();
  const serverLimit = Number(catalog.maxUtteranceMs ?? 15e3);
  const maxUtteranceMs = Math.max(1e3, Math.min(Number(settings.maxUtteranceMs ?? serverLimit), serverLimit) - 500);
  const frameMs = frame.length / rate * 1e3;
  const level = loudness(frame);
  if (!channel.recording && level > 2e-3) channel.update({ level: Math.min(1, level * 14) });
  if (!channel.recording) {
    channel.preroll.push(new Float32Array(frame));
    const keep = Math.ceil(PREROLL_MS / frameMs);
    if (channel.preroll.length > keep) channel.preroll.shift();
  }
  const result = channel.endpoint.push({
    level,
    frameMs,
    nowMs: Date.now(),
    recording: channel.recording,
    threshold: Number(settings.threshold ?? catalog.threshold ?? 0.012),
    silenceMs: Number(settings.silenceMs ?? catalog.silenceMs ?? 900),
    minSpeechMs: Number(settings.minSpeechMs ?? catalog.minSpeechMs ?? 0),
    maxUtteranceMs,
    calibrationEnd: channel.calibrateUntil,
    playing: channel.speaker?.playing === true,
    speaking: channel.state.phase === "speaking",
    playbackGuardUntil: channel.playbackGuardUntil,
    lastPlaybackAt: channel.lastPlaybackAt
  });
  if (channel.recording) {
    channel.utterance.push(new Float32Array(frame));
    if (result.voiced) {
      channel.dropSpeculation("resumed");
    } else {
      channel.maybeSpeculate(settings);
    }
    if (result.event === "endpoint" || result.event === "max-length") {
      trace(`utterance:end ${Math.round(channel.endpoint.elapsedMs)}ms of ${Math.round(maxUtteranceMs)}ms (silent ${Math.round(channel.endpoint.silentMs)})`);
      channel.finishUtterance();
    }
    return;
  }
  if (result.event === "onset") {
    channel.beginUtterance();
    return;
  }
  if (result.event === "barge-in") {
    channel.cutSpeech();
    channel.clearFiller();
    channel.interrupted = true;
    channel.muted = true;
    channel.update({ phase: "listening" });
    channel.beginUtterance();
  }
}
function beginUtterance(channel) {
  channel.recording = true;
  channel.clearFiller();
  channel.dropSpeculation("new-utterance");
  channel.speculationCount = 0;
  channel.update({ recording: true });
  channel.utterance = channel.preroll.slice();
  channel.preroll = [];
  channel.endpoint.resetUtterance();
  channel.turnMarks = null;
  channel.update({ phase: "listening" });
}
function finishUtterance(channel) {
  if (!channel.recording) return;
  channel.recording = false;
  channel.update({ recording: false });
  channel.endpoint.resetUtterance();
  const frames = channel.utterance;
  channel.utterance = [];
  if (frames.length === 0) return;
  const rate = channel.deviceRate || 48e3;
  const speculative = channel.speculation;
  channel.speculation = null;
  channel.turnMarks = { endAt: Date.now() };
  channel.playTick();
  void channel.recognize(wavOfFrames(frames, rate), speculative);
}
function playTick(channel) {
  try {
    channel.playbackGuardUntil = Math.max(channel.playbackGuardUntil, Date.now() + 180);
    const context = channel.speaker?.contextOf() ?? sharedAudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(1e-4, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.05, context.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(1e-4, context.currentTime + 0.09);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.1);
  } catch {
  }
}
async function waitForSpeech(channel, timeoutMs = 6e3) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = channel.speech();
    if (found !== null) {
      trace("speech:waited");
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
}
function cutSpeech(channel) {
  channel.speakGeneration += 1;
  channel.lastPlaybackAt = 0;
  const jobs = channel.jobs;
  channel.jobs = [];
  for (const job of jobs) {
    job.done = true;
    try {
      job.controller.abort();
    } catch {
    }
    channel.wakeJob(job);
    job.resolve?.();
  }
  channel.fillerJob = null;
  channel.speaker?.stop();
  if (channel.state.speakingKind !== "") channel.update({ speakingKind: "" });
}

// src/speech/voice.js
function voicePreference(channel) {
  const settings = channel.settings ?? loadSettings();
  const catalog = channel.catalog ?? {};
  const speaker = settings.speaker || catalog.voice?.speaker;
  if (!speaker) return null;
  const known = Array.isArray(catalog.voices) ? catalog.voices.find((v) => v.speaker === speaker) : void 0;
  const styles = known?.styles ?? ["natural"];
  const style = styles.includes(settings.style) ? settings.style : styles[0];
  return {
    speaker,
    speechRate: Number(settings.speechRate) || 0,
    pitch: Number(settings.pitch) || 0,
    style
  };
}
function remoteSummary(channel) {
  try {
    const namespaces = channel.ctx?.remote?.namespaces;
    if (!namespaces) return "none";
    const names = namespaces instanceof Map ? [...namespaces.keys()] : Object.keys(namespaces);
    const voice = names.filter((name) => /voice|speech/i.test(name));
    return `${names.length} 个，语音相关 ${voice.length ? voice.join("/") : "无"}`;
  } catch {
    return "unreadable";
  }
}
function voiceKey(channel) {
  const catalog = channel.catalog ?? {};
  return JSON.stringify([catalog.ttsProvider ?? "", catalog.sampleRate ?? 0, channel.voicePreference()]);
}
function phraseKey(channel, text) {
  return `${channel.voiceKey()}|${text}`;
}
function synthesisRequest(channel, text) {
  const request = { text };
  const voice = channel.voicePreference();
  if (voice !== null) request.voice = voice;
  return request;
}

// src/index.js
window.__ModuleLoader__.load({
  id: "dsh-voice-global",
  factory(require) {
    const React = require("react");
    const h = React.createElement;
    const bus = appBus;
    function matchesHotkey(event, spec) {
      const parts = String(spec || "").split("+").map((part) => part.trim().toLowerCase()).filter(Boolean);
      if (parts.length < 2) return false;
      const key = parts[parts.length - 1];
      const needAlt = parts.includes("alt");
      const needCtrl = parts.includes("ctrl") || parts.includes("control");
      const needMeta = parts.includes("meta") || parts.includes("cmd");
      const needShift = parts.includes("shift");
      if (needAlt !== event.altKey) return false;
      if (needCtrl !== event.ctrlKey) return false;
      if (needMeta !== event.metaKey) return false;
      if (needShift !== event.shiftKey) return false;
      return event.key.toLowerCase() === key;
    }
    function entryKey(entry) {
      if (entry.type === "transient") {
        const data = entry.event?.data ?? {};
        return `t:${String(data.attemptId)}:${String(data.step)}:${String(entry.event?.seq)}:${entry.event?.time ?? ""}`;
      }
      return `e:${String(entry.event?.seq ?? entry.event?.type)}`;
    }
    function speakable(text) {
      return String(text ?? "").replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "").replace(/[*_~#>]+/g, "").replace(/^\s*(?:[-+•]|\d+[.)])\s+/gm, "").replace(/[ \t]{2,}/g, " ").replace(/\n{2,}/g, "。").replace(/\n/g, "，");
    }
    function speakableSentence(text) {
      return speakable(text).replace(/[，,、：:；;\s]+$/u, "").trim();
    }
    function splitSentences(buffer, flush, maxChars, eager = 0) {
      const sentences = [];
      let rest = buffer;
      const terminator = /[。！？!?；;\n]/;
      const clause = /[，,、：:]/;
      let eagerLeft = Math.max(0, Number(eager) || 0);
      for (; ; ) {
        const text = rest;
        if (text.trim().length === 0) {
          rest = flush ? "" : rest;
          if (flush) return { sentences, rest: "" };
          return { sentences, rest };
        }
        let cut = -1;
        let soft = -1;
        for (let i = 0; i < text.length; i += 1) {
          const ch = text[i];
          if (terminator.test(ch)) {
            cut = i + 1;
            break;
          }
          if (clause.test(ch)) soft = i + 1;
          if (eagerLeft > 0) {
            if (soft >= eagerLeft) {
              cut = soft;
              break;
            }
            if (i + 1 >= eagerLeft * 2) {
              cut = i + 1;
              break;
            }
          }
          if (i + 1 >= maxChars) {
            cut = i + 1;
            break;
          }
        }
        if (cut < 0) {
          if (!flush) return { sentences, rest };
          const tail = text.trim();
          if (tail) sentences.push(tail);
          return { sentences, rest: "" };
        }
        const piece = text.slice(0, cut).trim();
        if (piece) {
          sentences.push(piece);
          eagerLeft = 0;
        }
        rest = text.slice(cut);
        if (rest.trim().length === 0 && !flush) return { sentences, rest };
      }
    }
    const makeSidebarEntry = createSidebarEntry({ h, React });
    const makeComposerEntry = createComposerEntry({ h, React });
    const makeSettingsPage = (ctx, callObserver) => createSettingsPage({
      h,
      React,
      speechOf: () => speechHolder.service,
      callObserver,
      cards: {
        speech: createSpeechCard({ h, React, ctx, remoteService, speechOf: () => speechHolder.service }),
        params: createParamsCard({ h }),
        vad: createVadCard({ h }),
        device: createDeviceCard({ h }),
        advanced: createAdvancedCard({ h })
      }
    });
    class VoiceChannel {
      constructor(ctx) {
        this.ctx = ctx;
        this.state = {
          phase: "idle",
          level: 0,
          userText: "",
          assistantText: "",
          error: null,
          sessionId: null,
          duration: 0,
          truncated: false,
          stage: "",
          waitedMs: 0,
          activity: "",
          autoMuted: false,
          agentActive: false,
          agentMs: 0,
          micMuted: false,
          speakerMuted: false,
          speakingKind: ""
        };
        this.listeners = /* @__PURE__ */ new Set();
        this.reference = null;
        this.binding = null;
        this.targetSessionId = null;
        this.unsubscribeWindow = null;
        this.stream = null;
        this.processor = null;
        this.source = null;
        this.analyser = null;
        this.catalog = null;
        this.speaker = null;
        this.closePresence();
        this.awaiting = false;
        this.interrupted = false;
        this.replyText = "";
        this.pending = "";
        this.closeTurn();
        this.turnTail = Promise.resolve();
        this.recording = false;
        this.utterance = [];
        this.preroll = [];
        this.endpoint = createEndpointDetector();
        this.calibrateUntil = 0;
        this.watchdog = null;
        this.deviceRate = 48e3;
        this.seenEntries = /* @__PURE__ */ new Set();
        this.speakGeneration = 0;
        this.jobs = [];
        this.playerRunning = false;
        this.ttsFailureReported = false;
        this.muted = false;
        this.speculation = null;
        this.speculationCount = 0;
        this.sessionPromise = null;
        this.generation = createGeneration();
        this.asrAbort = null;
        this.submitTail = Promise.resolve();
        this.primeControllers = /* @__PURE__ */ new Set();
        this.turnMarks = null;
        this.firstResponseMs = 0;
        this.micMuted = false;
        this.autoMuted = false;
        this.autoMuteOverride = false;
        this.speakerMuted = false;
        this.unmutedVolume = Number(DEFAULT_SETTINGS.volume);
        this.voiceWorkspaceId = null;
        this.voiceSessionTitle = "";
        this.sessionStamp = "";
        this.titleSummary = "";
        this.agentActive = false;
        this.agentSince = 0;
        this.agentClock = null;
        this.seenAgentEvents = /* @__PURE__ */ new Set();
        this.waitTimer = null;
        this.fillerTimer = null;
        this.fillerJob = null;
        this.fillerPhrase = null;
        this.fillerCursor = 0;
        this.lastFillerAt = 0;
        this.turnIndex = 0;
        this.presenceStream = null;
        this.presenceAbort = null;
        this.playbackGuardUntil = 0;
        this.lastPlaybackAt = 0;
        this.spokenSentences = 0;
        this.spokenOverflow = false;
        this.turnOpen = false;
        this.turnTail = Promise.resolve();
        this.turnRelease = null;
        this.durationSec = 0;
        this.durationStartedAt = 0;
        this.durationTimer = null;
        this.settleTimer = null;
      }
      /**
       * Subscribe to dock state changes.
       * @param {() => void} listener - invalidation callback.
       * @returns {() => void} unsubscribe.
       */
      subscribe(listener) {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      }
      /** @returns {object} the current immutable state. */
      getSnapshot() {
        if (this.state === void 0) {
          this.state = {
            phase: "idle",
            level: 0,
            userText: "",
            assistantText: "",
            error: null,
            sessionId: null
          };
        }
        return { ...this.state, recording: this.recording };
      }
      /**
       * Publish a partial state update.
       * @param {object} patch - fields to replace.
       */
      update(patch) {
        if ("recording" in patch) {
          this.recording = patch.recording;
          const { recording, ...rest } = patch;
          this.state = { ...this.state, ...rest };
        } else {
          this.state = { ...this.state, ...patch };
        }
        for (const listener of this.listeners) listener();
      }
      /** @returns {Promise<void>} resolves once the binding is installed. */
      async openSession(token = this.generation.currentToken()) {
        return openSession(this, typeof token === "number" ? this.generation.tokenOf(token) : token);
      }
      /** @param {object} token - call identity captured at start. */
      openSessionOnce(token = this.generation.currentToken()) {
        return openSessionOnce(this, typeof token === "number" ? this.generation.tokenOf(token) : token);
      }
      /**
       * Bind the call to one Session.
       * @param {string} id - Session id.
       * @param {object} token - call identity.
       * @param {boolean} [rename] - retitle the Session.
       * @returns {Promise<void>} resolves once bound.
       */
      async attachSession(id, token, rename = false) {
        return attachSession(this, id, token, rename);
      }
      /** @returns {Promise<string | null>} the voice workspace id. */
      async resolveVoiceWorkspace() {
        return resolveVoiceWorkspace(this);
      }
      /** @returns {string} time prefix for a Session title. */
      titleStamp() {
        return titleStamp(this);
      }
      /**
       * @param {string} [summary] - short topic.
       * @returns {string} Session title.
       */
      sessionTitleForNow(summary = "") {
        return sessionTitleForNow(this, summary);
      }
      /**
       * @param {string} text - first utterance.
       * @returns {string} short topic.
       */
      topicFromUtterance(text) {
        return topicFromUtterance(this, text);
      }
      /** @param {string} text - first utterance. */
      titleFromUtterance(text) {
        titleFromUtterance(this, text);
      }
      /**
       * End the call and release every resource.
       * @param {boolean} keepState - keep the current labels instead of resetting.
       * @param {boolean} [keepSession] - keep the Session binding.
       * @returns {Promise<void>} resolves once released.
       */
      async stop(keepState, keepSession) {
        return stop(this, keepState, keepSession);
      }
      /** @see splitSentences in the entry scope (frozen harness extracts it). */
      splitSentences(buffer, flush, maxChars, eager = 0) {
        return splitSentences(buffer, flush, maxChars, eager);
      }
      /** @see speakableSentence in the entry scope. */
      speakableSentence(text) {
        return speakableSentence(text);
      }
      /** @see entryKey in the entry scope. */
      entryKey(entry) {
        return entryKey(entry);
      }
      /** @see assistantTextOf in the entry scope. */
      assistantTextOf(event) {
        return assistantTextOf(event);
      }
      /** @returns {any} the speech service namespace, when the profile has one. */
      speech() {
        let service = speechHolder.service ?? remoteService(this.ctx, "voiceSpeech");
        if (service === null) {
          let remote = null;
          try {
            remote = this.ctx.remote;
          } catch {
            remote = null;
          }
          try {
            service = remote && remote.voiceSpeech ? remote.voiceSpeech : null;
          } catch {
            service = null;
          }
        }
        if (service !== null) this.voiceService = service;
        return service ?? this.voiceService ?? null;
      }
      /**
       * Compose the per-request voice selection.
       * @returns {object | null} a complete preference, or null to keep Host defaults.
       */
      voicePreference(...args) {
        return voicePreference(this, ...args);
      }
      remoteSummary(...args) {
        return remoteSummary(this, ...args);
      }
      voiceKey(...args) {
        return voiceKey(this, ...args);
      }
      phraseKey(...args) {
        return phraseKey(this, ...args);
      }
      synthesisRequest(...args) {
        return synthesisRequest(this, ...args);
      }
      primePhrase(...args) {
        return primePhrase(this, ...args);
      }
      fillerPhrases(...args) {
        return fillerPhrases(this, ...args);
      }
      pickFillerPhrase(...args) {
        return pickFillerPhrase(this, ...args);
      }
      fillerText(...args) {
        return fillerText(this, ...args);
      }
      armFiller(...args) {
        return armFiller(this, ...args);
      }
      clearFiller(...args) {
        return clearFiller(this, ...args);
      }
      startWaitClock(...args) {
        return startWaitClock(this, ...args);
      }
      stopWaitClock(...args) {
        return stopWaitClock(this, ...args);
      }
      playTick(...args) {
        return playTick(this, ...args);
      }
      waitForSpeech(...args) {
        return waitForSpeech(this, ...args);
      }
      openPresence(...args) {
        return openPresence(this, ...args);
      }
      closePresence(...args) {
        return closePresence(this, ...args);
      }
      cutSpeech(...args) {
        return cutSpeech(this, ...args);
      }
      startCallClock(...args) {
        return startCallClock(this, ...args);
      }
      stopCallClock(...args) {
        return stopCallClock(this, ...args);
      }
      async start(options = {}) {
        return start(this, options);
      }
      report(stage, error51) {
        return report(this, stage, error51);
      }
      openMicrophone(...args) {
        return openMicrophone(this, ...args);
      }
      onFrame(...args) {
        return onFrame(this, ...args);
      }
      beginUtterance(...args) {
        return beginUtterance(this, ...args);
      }
      maybeSpeculate(...args) {
        return maybeSpeculate(this, ...args);
      }
      dropSpeculation(...args) {
        return dropSpeculation(this, ...args);
      }
      markFirstAudio(...args) {
        return markFirstAudio(this, ...args);
      }
      scheduleSettle(...args) {
        return scheduleSettle(this, ...args);
      }
      enterSpeaking(...args) {
        return enterSpeaking(this, ...args);
      }
      onAudioScheduled(...args) {
        return onAudioScheduled(this, ...args);
      }
      settlePlayback(...args) {
        return settlePlayback(this, ...args);
      }
      finishUtterance(...args) {
        return finishUtterance(this, ...args);
      }
      recognize(...args) {
        return recognize(this, ...args);
      }
      withDeadline(...args) {
        return withDeadline(this, ...args);
      }
      acquireSubmit(...args) {
        return acquireSubmit(this, ...args);
      }
      closeTurn(...args) {
        return closeTurn(this, ...args);
      }
      armWatchdog(...args) {
        return armWatchdog(this, ...args);
      }
      activityFromTool(...args) {
        return activityFromTool(this, ...args);
      }
      noteToolCall(...args) {
        return noteToolCall(this, ...args);
      }
      touchAgent(...args) {
        return touchAgent(this, ...args);
      }
      endAgentWork(...args) {
        return endAgentWork(this, ...args);
      }
      trackAgentEvents(...args) {
        return trackAgentEvents(this, ...args);
      }
      onEventWindow(...args) {
        return onEventWindow(this, ...args);
      }
      consume(...args) {
        return consume(this, ...args);
      }
      appendReply(...args) {
        return appendReply(this, ...args);
      }
      flushSentences(...args) {
        return flushSentences(this, ...args);
      }
      flushReply(...args) {
        return flushReply(this, ...args);
      }
      speak(text, kind = "answer") {
        return speak(this, text, kind);
      }
      /**
       * Wake whoever waits on one job: the player, or the producer idle slot.
       * @param {object} job - queued sentence.
       */
      wakeJob(job) {
        wakeJob(job);
      }
      /**
       * Wait for the next chunk of one job or for its completion.
       * @param {object} job - queued sentence.
       * @param {number} consumed - chunks of this job already played.
       * @returns {Promise<void>} resolved when more audio or completion is known.
       */
      nextChunk(job, consumed) {
        return nextChunk(job, consumed);
      }
      /** Start synthesis for the jobs close enough to playback to matter. */
      pumpSpeech() {
        pumpSpeech(this);
      }
      /**
       * Start the synthesis request for one job.
       * @param {object} job - queued sentence.
       */
      startJob(job) {
        startJob(this, job);
      }
      /** Play queued jobs in submit order while their producers run in parallel. */
      playJobs() {
        return playJobs(this);
      }
      /**
       * Change playback volume and persist it.
       * @param {number} volume - 0 through 1.
       */
      setVolume(volume) {
        const clamped = Math.max(0, Math.min(1, volume));
        this.unmutedVolume = clamped;
        if (this.speaker !== null && !this.speakerMuted) this.speaker.volume = clamped;
        this.settings = saveSettings({ volume: clamped });
        this.update({});
      }
      /**
       * Mute or unmute the local microphone.
       *
       * Muting drops any partially captured utterance rather than submitting
       * half of it later; frames arriving while muted are ignored entirely.
       * @param {boolean} muted - whether input should be discarded.
       */
      setMicMuted(muted) {
        const next = Boolean(muted);
        if (next === this.micMuted) return;
        this.micMuted = next;
        if (next) {
          this.dropSpeculation("mic-muted");
          this.recording = false;
          this.utterance = [];
          this.preroll = [];
          this.endpoint.resetUtterance();
          this.update({ micMuted: true, recording: false, level: 0 });
        } else {
          this.update({ micMuted: false });
        }
      }
      /** Whether microphone frames are currently discarded for any reason. */
      micIsMuted() {
        return this.micMuted === true || this.autoMuted === true;
      }
      /**
       * Temporary auto-mute while the agent works.
       *
       * A user who explicitly opens the mic during auto-mute wins for the rest
       * of that turn; the next turn arms auto-mute again.
       * @param {boolean} muted - desired automatic state.
       */
      setAutoMuted(muted) {
        const wanted = Boolean(muted) && this.autoMuteOverride !== true && this.settings?.autoMuteWhileThinking !== false;
        const next = wanted && this.state.phase !== "speaking";
        if (next === this.autoMuted) return;
        this.autoMuted = next;
        if (next) {
          this.dropSpeculation("auto-muted");
          this.recording = false;
          this.utterance = [];
          this.preroll = [];
          this.endpoint.resetUtterance();
          this.update({ autoMuted: true, recording: false, level: 0 });
        } else {
          this.update({ autoMuted: false });
        }
      }
      /**
       * One-click toggle used by the mic control: opening during auto-mute also
       * overrides auto-mute for this turn.
       */
      toggleMicMute() {
        if (this.micIsMuted()) {
          this.autoMuteOverride = true;
          this.micMuted = false;
          this.autoMuted = false;
          this.dropSpeculation("mic-unmuted");
          this.update({ micMuted: false, autoMuted: false });
          return;
        }
        this.autoMuteOverride = false;
        this.setMicMuted(true);
      }
      /**
       * One-click toggle for the playback control: mute or unmute the reply
       * without losing the saved volume.
       */
      toggleSpeakerMute() {
        this.setSpeakerMuted(!this.speakerMuted);
      }
      /**
       * Mute the assistant's playback without losing the saved volume.
       * @param {boolean} muted - whether playback should be silent.
       */
      setSpeakerMuted(muted) {
        const next = Boolean(muted);
        if (next === this.speakerMuted) return;
        this.speakerMuted = next;
        if (this.speaker !== null) {
          if (next) {
            this.unmutedVolume = this.speaker.volume;
            this.speaker.volume = 0;
          } else {
            this.speaker.volume = this.unmutedVolume || 1;
          }
        }
        if (next) this.speaker?.stop();
        this.update({ speakerMuted: next });
      }
    }
    function assistantTextOf(event) {
      const content = event?.data?.content ?? event?.data?.message?.content;
      if (!Array.isArray(content)) return "";
      let text = "";
      for (const block of content) {
        if (block && block.type === "text" && typeof block.text === "string") text += block.text;
      }
      return text;
    }
    return {
      /**
       * Static declaration: the dynamic client runner activates a plugin only
       * from this exported list, and a plain function's properties are not
       * read. `remote.voiceSpeech` is declared so the runner lets this plugin
       * read the namespace; it only resolves once the Host has the speech
       * package at the profile root, which is why voice-call's nested copy had
       * to be hoisted.
       */
      inject: [...CLIENT_INJECT],
      /**
       * Register the dock and the settings section.
       * @param {any} ctx - client plugin context with every declared service.
       */
      apply(ctx) {
        trace("apply:start");
        const channels = /* @__PURE__ */ new Map();
        const globalChannel = new VoiceChannel(ctx);
        const callSubscribers = /* @__PURE__ */ new Set();
        let callActiveSeen = false;
        const publishCallChange = () => {
          const active = liveChannel() !== null;
          if (active === callActiveSeen) return;
          callActiveSeen = active;
          for (const listener of [...callSubscribers]) {
            try {
              listener(active);
            } catch {
            }
          }
        };
        const watchCallChannel = (channel) => channel.subscribe(publishCallChange);
        if (globalThis.localStorage?.getItem(STORAGE.debug) === "1") {
          globalThis.__vgChannel = globalChannel;
        }
        const channelFor = (sessionId) => {
          if (typeof sessionId !== "string" || sessionId === "") return globalChannel;
          let own = channels.get(sessionId);
          if (own === void 0) {
            own = new VoiceChannel(ctx);
            channels.set(sessionId, own);
            watchCallChannel(own);
          }
          return own;
        };
        const liveChannel = () => {
          if (globalChannel.getSnapshot().phase !== "idle") return globalChannel;
          for (const own of channels.values()) {
            if (own.getSnapshot().phase !== "idle") return own;
          }
          return null;
        };
        watchCallChannel(globalChannel);
        callActiveSeen = liveChannel() !== null;
        const callObserver = {
          isActive: () => liveChannel() !== null,
          subscribe(listener) {
            callSubscribers.add(listener);
            if (callSubscribers.size === 1) callActiveSeen = liveChannel() !== null;
            return () => {
              callSubscribers.delete(listener);
            };
          }
        };
        const dial = async (target, options = {}) => {
          const running = liveChannel();
          if (running !== null && running !== target) {
            target.update({
              phase: "error",
              error: t(
                "正在另一通通话中，先挂断那一通再拨号",
                "Another call is in progress; hang it up first"
              )
            });
            return;
          }
          await target.start(options);
        };
        if (globalThis.localStorage?.getItem(STORAGE.debug) === "1") {
          globalThis.__vgChannels = channels;
          globalThis.__vgDial = dial;
        }
        ctx.effect(() => installStyles(), `${LOG_TAG}: styles`);
        ctx.effect(() => attachDock(ctx, globalChannel, { dial }, { matchesHotkey }), `${LOG_TAG}: call window`);
        const SidebarEntry = makeSidebarEntry(globalChannel, { dial });
        const ComposerEntry = makeComposerEntry(() => null);
        let composerDispose = null;
        let composerAttempts = 0;
        const mountComposerEntry = () => {
          if (composerDispose !== null) return true;
          try {
            composerDispose = ctx.slots.register({
              name: SLOTS.composer,
              id: "voice-global",
              order: 120,
              // The seat is session-scoped: the renderer calls this factory
              // once per rendered conversation with that conversation's id, and
              // it is what makes the call belong here instead of 语音频道.
              inject: (sessionId) => {
                const channel = channelFor(sessionId);
                return {
                  channel,
                  startCall: () => dial(channel, { selfSessionId: sessionId })
                };
              }
            }, ComposerEntry);
            return true;
          } catch (error51) {
            composerAttempts += 1;
            const message = String(error51?.message ?? error51);
            if (composerAttempts <= 1) trace(`composer:wait ${message.slice(0, 100)}`);
            if (!/is not declared/i.test(message)) {
              console.warn("[voice-global] composer entry not mounted:", message.slice(0, 140));
            }
            return false;
          }
        };
        ctx.effect(() => {
          const stop2 = ctx.slots.inject(SLOTS.composer, () => {
            if (mountComposerEntry()) return () => {
            };
            return () => {
            };
          });
          const timer = setInterval(() => {
            if (mountComposerEntry() || composerAttempts > 40) clearInterval(timer);
          }, 250);
          return () => {
            clearInterval(timer);
            try {
              stop2?.();
            } catch {
            }
            try {
              composerDispose?.();
            } catch {
            }
            composerDispose = null;
          };
        }, `${LOG_TAG}: composer entry`);
        mountComposerEntry();
        let sidebarRegistered = false;
        const entryTimer = setTimeout(() => {
          if (sidebarRegistered) return;
          trace("sidebar:missing");
          bus.emit(BUS_EVENTS.entryFailed);
        }, 2500);
        const reportEntryFailure = (error51) => {
          clearTimeout(entryTimer);
          trace(`sidebar:failed ${String(error51?.message ?? error51).slice(0, 80)}`);
          bus.emit(BUS_EVENTS.entryFailed);
        };
        try {
          ctx.slots.inject(SLOTS.sidebar, () => {
            try {
              const dispose = ctx.slots.register({
                name: SLOTS.sidebar,
                id: "voice-global",
                order: 120
              }, SidebarEntry);
              sidebarRegistered = true;
              clearTimeout(entryTimer);
              return dispose;
            } catch (error51) {
              reportEntryFailure(error51);
              return () => {
              };
            }
          });
        } catch (error51) {
          reportEntryFailure(error51);
        }
        attachVoiceRemotes(ctx);
        for (const attach of [
          ["remote.voiceSpeech", speechHolder, "speech"],
          ["remote.personalAgent", personalHolder, "personal"]
        ]) {
          const [namespace, holder, label] = attach;
          try {
            ctx.inject?.([namespace], (inner) => {
              holder.service = namespace === "remote.voiceSpeech" ? inner.remote.voiceSpeech : inner.remote.personalAgent;
              trace(`${label}:attached`);
              return () => {
                holder.service = null;
              };
            });
          } catch (error51) {
            trace(`${label}:pending ${String(error51?.message ?? error51).slice(0, 60)}`);
          }
        }
        const SettingsPage = makeSettingsPage(ctx, callObserver);
        ctx.slots.inject(SLOTS.settings, () => ctx.slots.register({
          name: SLOTS.settings,
          id: "voice-global",
          order: 30,
          label: () => "dsh-voice-global"
        }, SettingsPage));
      },
      // The browser bundle loader ignores unknown exports; the offline harness
      // sets `globalThis.__VG_TEST__` before loading this module so the pipeline
      // can be driven without a real microphone or speech provider.
      ...globalThis.__VG_TEST__ === true ? {
        __test__: {
          VoiceChannel,
          Speaker,
          attachDock,
          installStyles,
          makeSidebarEntry,
          makeComposerEntry,
          makeSettingsPage,
          createErrorCard,
          statusFor,
          composerStatusOf,
          describeFailure,
          mountVoiceRemotes,
          attachVoiceRemotes,
          REMOTE_CONTRIBUTIONS,
          // Full card factories for tests: the standalone settings page renders them.
          cardComponents: {
            speech: (context) => createSpeechCard({ h, React, ctx: context, remoteService, speechOf: () => speechHolder.service }),
            params: () => createParamsCard({ h }),
            vad: () => createVadCard({ h }),
            device: () => createDeviceCard({ h }),
            advanced: () => createAdvancedCard({ h })
          },
          splitSentences,
          speakable,
          speakableSentence,
          wavOfFrames,
          audioCache,
          audioRuntime
        }
      } : {}
    };
  }
});
