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
var CREDENTIAL_REFS = {
  deepseekApiKey: "DEEPSEEK_API_KEY",
  speechApiKey: "SPEECH_API_KEY",
  speechAppId: "SPEECH_APP_ID",
  speechAccessToken: "SPEECH_ACCESS_TOKEN"
};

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
  const config = { ...DEFAULTS, ...options };
  let noiseFloor = Infinity;
  let silentMs = 0;
  let voicedMs = 0;
  let elapsedMs = 0;
  const onsetThreshold = (threshold) => {
    const floor = Number.isFinite(noiseFloor) ? noiseFloor : 0;
    return Math.min(threshold * config.onsetCapRatio, Math.max(threshold, floor * config.onsetFloorRatio));
  };
  const releaseThreshold = (threshold, onset) => {
    const floor = Number.isFinite(noiseFloor) ? noiseFloor : 0;
    return Math.min(onset * config.releaseCapRatio, Math.max(threshold * config.releaseRatio, floor * config.releaseFloorRatio));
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
    noiseFloor += (level - noiseFloor) * config.noiseAlpha;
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
    const echoWindow = playing || nowMs - lastPlaybackAt < config.echoTailMs;
    const bargeBar = echoWindow ? onset * config.bargeInRatio : onset;
    if (level > bargeBar) voicedMs += frameMs;
    else voicedMs = 0;
    if (nowMs < playbackGuardUntil) voicedMs = 0;
    const needed = echoWindow ? Math.max(minSpeechMs, config.bargeInMinMs) : Math.max(minSpeechMs, config.onsetMinMs);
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
   */
  append(audio, rate, tag = 0) {
    const samples = floatOfPcm16(bytesOf(audio));
    if (samples.length === 0) return;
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
    this.sources.set(source, { source, gain, tag });
    source.onended = () => {
      this.sources.delete(source);
      try {
        gain.disconnect();
      } catch {
      }
      if (this.sources.size === 0) this.onIdle?.();
    };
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
function failureParts(error) {
  const code = String(error?.code ?? error?.error?.code ?? "");
  const details = error?.details ?? error?.data ?? error?.error?.details ?? error?.error?.data ?? {};
  const message = String(error?.message ?? error?.error?.message ?? "");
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
function describeFailure(stage, error) {
  const { code, details } = failureParts(error);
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
      const error = new Error(String(failure.code ?? "remote failure"));
      error.code = failure.code;
      error.details = failure.details ?? failure.data ?? {};
      throw error;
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
    waiters: []
  };
  job.promise = new Promise((resolve) => {
    job.resolve = resolve;
  });
  channel.jobs.push(job);
  if (kind === "filler") channel.fillerJob = job;
  const cached = audioCache.get(key);
  if (cached !== void 0) {
    job.chunks = cached.slice();
    job.done = true;
    trace("speech:cache-hit");
  }
  pumpSpeech(channel);
  return job.promise;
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
    return;
  }
  let stream;
  try {
    stream = unwrap(speech.synthesize(channel.synthesisRequest(job.text), job.controller.signal));
  } catch (error) {
    job.failure = error;
    job.done = true;
    wakeJob(job);
    channel.report("tts", error);
    trace(`speak:rejected ${String(error?.message ?? error).slice(0, 120)}`);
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
    } catch (error) {
      if (job.generation === channel.speakGeneration) {
        job.failure = error;
        trace(`speak:failed ${String(error?.message ?? error).slice(0, 120)}`);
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
      channel.enterSpeaking();
      let index = 0;
      try {
        while (job.generation === channel.speakGeneration && !token.isStale() && channel.speaker !== null) {
          if (index < job.chunks.length) {
            const chunk = job.chunks[index];
            index += 1;
            try {
              channel.speaker.append(chunk.audio, Number(chunk.sampleRate ?? channel.catalog?.sampleRate ?? 24e3), job.tag);
            } catch (error) {
              job.failure = error;
              trace(`playback:dropped ${String(error?.message ?? error).slice(0, 120)}`);
              break;
            }
            channel.lastPlaybackAt = Date.now();
            if (index === 1) channel.playbackGuardUntil = Date.now() + 150;
            if (job.kind === "answer") channel.markFirstAudio();
            channel.scheduleSettle();
            continue;
          }
          if (job.done) break;
          const stalled = await channel.withDeadline(nextChunk(job, index), 2e4, "timeout");
          if (stalled === "timeout") {
            job.failure = new Error("tts stall");
            trace("speak:stalled");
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
    if (!token.isStale() && channel.speaker !== null && !channel.awaiting && !channel.speaker.playing) {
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
  // Short enough to feel responsive, long enough not to cut a hesitation.
  silenceMs: 400,
  threshold: 0.012,
  minSpeechMs: 200,
  maxUtteranceMs: 14e3,
  maxChars: 600,
  // A voice reply can start on its first clause instead of its first full
  // stop. The comma cut usually sends the first synthesis request a second
  // earlier, which is most of the delay a listener notices. 0 waits for the
  // punctuation, the old behaviour.
  firstChunkChars: 10,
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
  position: absolute; box-sizing: border-box; width: 300px; min-height: 82px; pointer-events: auto;
  border: 1px solid var(--vg-line); border-radius: 12px; overflow: hidden;
  display: flex; flex-direction: column;
  color: var(--vg-text); background: var(--vg-bg);
  box-shadow: 0 1px 2px rgba(15, 17, 21, .06), 0 14px 32px -10px rgba(15, 17, 21, .20);
  -webkit-backdrop-filter: blur(20px) saturate(180%); backdrop-filter: blur(20px) saturate(180%);
  font-family: inherit; font-size: 13px; line-height: 1.5;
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

/* 顶部一条：状态点、标题、状态、计时、图钉、收起、挂断，整条可拖动 */
.vg-bar { flex: none; display: flex; align-items: center; gap: 6px; height: 42px; padding: 0 6px 0 12px; box-sizing: border-box; cursor: grab; touch-action: none; user-select: none; }
.vg-bar:active { cursor: grabbing; }
.vg-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--vg-blue); flex: none; }
.vg-call[data-mode="recording"] .vg-dot { background: var(--vg-green); }
.vg-call[data-mode="speaking"] .vg-dot { background: var(--vg-green); }
.vg-call[data-mode="thinking"] .vg-dot { background: var(--vg-amber); }
.vg-call[data-mode="error"] .vg-dot { background: var(--vg-red); }
.vg-title { flex: none; font-size: 13px; font-weight: 500; color: var(--vg-text); white-space: nowrap; }
.vg-call[data-size="compact"] .vg-status { max-width: 96px; }
.vg-status { flex: 1 1 auto; min-width: 0; font-size: 12px; color: var(--vg-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.vg-call[data-mode="error"] .vg-status { color: var(--vg-red); }
/* panel typography: design panel is 13px/1.55; the wrapper inherited 16 */
.vg-set.sp, .vg-set.sp .sp-card, .vg-set.sp .sp-row { font-size: 13px; line-height: 1.55; }
.vg-set .sp-row .sp-val { text-align: left; }
/* the design panel owns its own spacing; the old card wrapper must not add any */
.vg-set.sp { gap: 0; padding: 0; border: 0; background: transparent; box-shadow: none; max-width: none; }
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
/* R3: a failure wraps and is never cut by the old 96px compact rule. */
.vg-call[data-mode="error"] .vg-status {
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
.vg-timer { flex: none; font-size: 12px; color: var(--vg-muted); font-variant-numeric: tabular-nums; margin-left: 2px; }
.vg-icon-btn {
  width: 26px; height: 26px; flex: none; padding: 0; border: 0; border-radius: 6px;
  display: grid; place-items: center; background: transparent; color: var(--vg-muted);
  cursor: pointer; transition: background .12s ease, color .12s ease;
}
.vg-icon-btn:hover { background: var(--vg-hover); color: var(--vg-text); }
.vg-icon-btn:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-icon-btn svg { width: 15px; height: 15px; display: block; }
.vg-icon-btn.on { color: var(--vg-blue); }
.vg-icon-btn.hang { color: var(--vg-red); }
.vg-icon-btn.hang:hover { background: rgba(194, 54, 61, .10); }
.vg-call[data-pinned="false"] .vg-pin { color: var(--vg-faint); }

/* 对话：只在 full 档出现，默认展示最近两句 */
.vg-scene { flex: 0 1 auto; min-height: 0; max-height: 196px; overflow: auto; padding: 4px 14px 12px; display: grid; align-content: start; gap: 6px; scrollbar-width: thin; }
.vg-row { display: none; grid-template-columns: 22px 1fr; gap: 8px; }
.vg-row.has-text { display: grid; }
.vg-who { font-size: 12px; line-height: 1.5; color: var(--vg-muted); font-weight: 500; }
.vg-row.ai .vg-who { color: var(--vg-text); }
.vg-text { font-size: 13px; line-height: 1.55; color: var(--vg-text); word-break: break-word; white-space: pre-wrap; }
.vg-call[data-size="compact"] .vg-scene { display: none; }
.vg-call[data-size="full"] { min-height: 300px; }
/* In the readable form the status gets its own row, so a sentence is never cut to 96px. */
.vg-call[data-size="full"] .vg-bar { flex-wrap: wrap; height: auto; min-height: 42px; padding-bottom: 4px; row-gap: 2px; }
.vg-call[data-size="full"] .vg-status { flex: 1 1 100%; order: 9; min-width: 120px; white-space: normal; text-overflow: clip; }
.vg-call[data-size="full"] .vg-status.vg-status-row { display: block; }
.vg-call[data-size="full"] .vg-scene { flex: 0 1 auto; border-top: 1px solid var(--vg-line); padding-top: 10px; }

/* 底部一格：麦克风 / 音量 / 挂断 */
.vg-controls { flex: none; display: flex; align-items: center; gap: 4px; padding: 0 10px 10px; }
.vg-call[data-size="full"] .vg-controls { border-top: 1px solid var(--vg-line); padding-top: 10px; }
.vg-action {
  height: 30px; flex: 1 1 0; min-width: 0; padding: 0 8px; box-sizing: border-box;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--vg-line); border-radius: 8px; background: var(--vg-solid);
  font: inherit; font-size: 12px; color: var(--vg-text); cursor: pointer; white-space: nowrap;
  transition: background .12s ease, border-color .12s ease;
}
.vg-action:hover { background: var(--vg-hover); }
.vg-action:focus-visible { outline: 2px solid var(--vg-blue); outline-offset: 1px; }
.vg-action svg { width: 14px; height: 14px; flex: none; }
.vg-action.on { color: var(--vg-amber); border-color: color-mix(in srgb, var(--vg-amber) 40%, var(--vg-line)); }
.vg-action.hang { flex: 0 0 auto; color: var(--vg-red); border-color: color-mix(in srgb, var(--vg-red) 35%, var(--vg-line)); }
.vg-action.hang:hover { background: rgba(194, 54, 61, .08); }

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
${SETTINGS_CSS}`;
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

// src/ui/dock/error-card.js
function errorText(state) {
  const error = state?.error;
  if (typeof error === "string") return error || t("出错了", "Something went wrong");
  if (error && typeof error === "object") {
    if (typeof error.reason === "string" && error.reason !== "") {
      const label = STAGE_LABEL[error.stage] ?? t("语音服务", "Speech service");
      return t(`${label}失败 · ${error.reason}`, `${label} failed · ${error.reason}`);
    }
    if (typeof error.message === "string" && error.message !== "") return error.message;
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
  const seconds = Math.floor(Math.max(0, Number(state.agentActive ? state.agentMs : state.waitedMs) || 0) / 1e3);
  const elapsed = seconds >= 1 ? t(`，用时 ${seconds} 秒`, `, ${seconds}s`) : "";
  const activity = String(state.activity || "");
  if (state.agentActive === true || state.phase === "thinking") {
    if (state.stage === "transcribing") return t(`正在识别${elapsed}…`, `Transcribing${elapsed}…`);
    if (state.stage === "queued") return t(`等上一轮回答完${elapsed}`, `After the previous answer${elapsed}`);
    return t(
      `深度求索${elapsed}${activity === "" ? "" : ` · ${activity}`}…`,
      `DeepSeek working${elapsed}${activity === "" ? "" : ` · ${activity}`}…`
    );
  }
  if (state.phase === "speaking") return t("AI 正在说话", "AI is speaking");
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

// src/ui/dock/bar.js
function createBar() {
  const bar = el("div", "vg-bar");
  bar.appendChild(el("span", "vg-dot"));
  bar.appendChild(el("span", "vg-title", t("语音通话", "Voice call")));
  const status = el("div", "vg-status", t("连接中…", "Connecting…"));
  bar.appendChild(status);
  const timer = el("span", "vg-timer", "00:00");
  bar.appendChild(timer);
  const pinButton = el("button", "vg-icon-btn vg-pin");
  pinButton.type = "button";
  pinButton.title = t("固定在右下角", "Pin to the corner");
  pinButton.setAttribute("aria-pressed", "false");
  pinButton.appendChild(icon(PIN_ICON));
  bar.appendChild(pinButton);
  const sizeButton = el("button", "vg-icon-btn vg-size");
  sizeButton.type = "button";
  sizeButton.title = t("展开对话", "Show transcript");
  sizeButton.setAttribute("aria-expanded", "false");
  const sizeGlyph = icon(CHEVRON_ICON.down);
  sizeButton.appendChild(sizeGlyph);
  bar.appendChild(sizeButton);
  const minButton = el("button", "vg-icon-btn vg-min");
  minButton.type = "button";
  minButton.title = t("收起为小胶囊", "Collapse to pill");
  minButton.appendChild(icon(MINUS_ICON));
  bar.appendChild(minButton);
  const hang = el("button", "vg-icon-btn hang vg-hang");
  hang.type = "button";
  hang.title = t("挂断", "Hang up");
  hang.appendChild(icon(PHONE_PATH, { stroke: false, transform: "rotate(135 12 12)" }));
  bar.appendChild(hang);
  return { bar, status, timer, pinButton, sizeButton, sizeGlyph, minButton, hang };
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
  const { bar, status, timer, pinButton, sizeButton, sizeGlyph, minButton, hang } = createBar();
  const errorCard = createErrorCard({ channel });
  const scene = el("div", "vg-scene");
  const row = (className, who) => {
    const node = el("div", `vg-row${className === "" ? "" : ` ${className}`}`);
    node.appendChild(el("span", "vg-who", who));
    const text = el("span", "vg-text");
    node.appendChild(text);
    scene.appendChild(node);
    return { node, text };
  };
  const meRow = row("", t("你", "You"));
  const aiRow = row("ai", "AI");
  const controls = el("div", "vg-controls");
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
  call.appendChild(bar);
  call.appendChild(errorCard.node);
  call.appendChild(scene);
  call.appendChild(controls);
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
    const anchor = pinned ? cornerPosition(width, height) : {
      x: manualPosition.x ?? Math.max(8, window.innerWidth - width - 24),
      y: manualPosition.y ?? 52
    };
    call.style.left = "0px";
    call.style.top = "0px";
    const rendered = call.getBoundingClientRect();
    const liveHeight = rendered.height > 0 ? rendered.height : height;
    position = clampRect(anchor.x, anchor.y, width, liveHeight);
    call.style.left = `${position.x}px`;
    call.style.top = `${position.y}px`;
    sizeButton.title = size === "full" ? t("收起对话", "Hide transcript") : t("展开对话", "Show transcript");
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
    if (!active) return;
    applyPosition();
    applySkin();
    const mode = snapshot.phase === "error" ? "error" : snapshot.recording ? "recording" : snapshot.phase === "speaking" ? "speaking" : snapshot.phase === "thinking" ? "thinking" : "listening";
    call.dataset.mode = mode;
    status.textContent = statusFor(snapshot, size === "compact");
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
    if (ai === "" && mode === "thinking") {
      aiRow.text.textContent = t("正在想…", "Thinking…");
      aiRow.node.classList.add("has-text");
    } else {
      aiRow.text.textContent = ai;
      aiRow.node.classList.toggle("has-text", ai !== "");
    }
    scene.scrollTop = scene.scrollHeight;
    const micMuted = snapshot.micMuted === true || snapshot.autoMuted === true;
    micControl.button.classList.toggle("on", micMuted);
    micControl.button.title = snapshot.autoMuted === true && snapshot.micMuted !== true ? t("AI 思考中已自动静音，点一下开麦", "Auto-muted while the agent works; tap to open") : snapshot.micMuted ? t("取消静音", "Unmute") : t("静音", "Mute");
    micControl.label.textContent = snapshot.micMuted === true ? t("取消静音", "Unmute") : snapshot.autoMuted === true ? t("自动静音", "Auto-muted") : t("静音", "Mute");
    const speakerMuted = snapshot.speakerMuted === true;
    speakerControl.button.classList.toggle("on", speakerMuted);
    speakerControl.label.textContent = speakerMuted ? t("静音", "Muted") : t("播放", "Speaker");
    speakerControl.button.title = speakerMuted ? t("恢复播放", "Unmute the reply") : t("静音播放", "Mute the reply");
    pinButton.setAttribute("aria-pressed", pinned ? "true" : "false");
    pinButton.classList.toggle("on", pinned);
    pinButton.title = pinned ? t("已固定在右下角", "Pinned to the corner") : t("固定在右下角", "Pin to the corner");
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
  minButton.addEventListener("click", collapse);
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
    persistGeometry();
    update();
  });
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
            title,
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
  autoMuted: false
});

// src/ui/composer.js
function errorText2(state) {
  const error = state?.error;
  if (typeof error === "string") return error || "出错了";
  if (error && typeof error === "object" && typeof error.message === "string") return error.message;
  return "出错了";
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
    const statusOf = (state) => {
      if (state.phase === "error") return errorText2(state);
      if (state.phase === "starting") return t("连接中…", "Connecting…");
      if ((state.micMuted === true || state.autoMuted === true) && (state.phase === "listening" || state.recording)) {
        return state.autoMuted === true && state.micMuted !== true ? t("AI 工作中 · 麦克风已自动静音", "Agent is working · microphone auto-muted") : t("麦克风已静音", "Microphone muted");
      }
      if (state.recording) return t("正在听你说…", "Listening to you…");
      const seconds = Math.floor(Math.max(0, Number(state.agentActive ? state.agentMs : state.waitedMs) || 0) / 1e3);
      const elapsed = seconds >= 1 ? t(`，用时 ${seconds} 秒`, `, ${seconds}s`) : "";
      const activity = String(state.activity || "");
      if (state.agentActive === true || state.phase === "thinking") {
        if (state.stage === "transcribing") return t(`正在识别${elapsed}…`, `Transcribing${elapsed}…`);
        if (state.stage === "queued") return t(`等上一轮回答完${elapsed}`, `After the previous answer${elapsed}`);
        return t(
          `深度求索${elapsed}${activity === "" ? "" : ` · ${activity}`}…`,
          `DeepSeek working${elapsed}${activity === "" ? "" : ` · ${activity}`}…`
        );
      }
      if (state.phase === "speaking") return t("AI 正在说话", "AI is speaking");
      return t("在听 · 直接说话", "Listening · just talk");
    };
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
        h("span", { className: "vg-panel-title" }, t("语音通话", "Voice call")),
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
          title: label,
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
function createControls({ h, draft, set }) {
  const row = (key, label, subLabel, control, value) => h(
    "div",
    { className: "vg-set-row" },
    h("span", { className: "vg-set-key" }, label, subLabel ? h("small", null, subLabel) : null),
    h("div", { className: "vg-set-ctl" }, control),
    value !== void 0 && value !== null ? h("span", { className: "vg-set-val" }, value) : null
  );
  const numberInput = (key, options, extra) => h("input", {
    type: "number",
    className: `vg-set-input num${extra === void 0 ? "" : ` ${extra}`}`,
    value: draft[key],
    ...options,
    onChange: (event) => set(key, Number(event.target.value))
  });
  const range = (key, options) => h("input", {
    type: "range",
    className: "vg-set-range",
    value: draft[key],
    ...options,
    onChange: (event) => set(key, Number(event.target.value))
  });
  const toggle = (key) => h("button", {
    type: "button",
    className: "vg-set-switch",
    role: "switch",
    "aria-checked": String(draft[key] !== false),
    "aria-label": key,
    onClick: () => {
      set(key, draft[key] === false);
    }
  });
  const select = (key, options) => h("select", {
    className: "vg-set-select",
    value: draft[key] ?? "",
    onChange: (event) => set(key, event.target.value)
  }, ...options);
  const segment = (key, values) => h(
    "div",
    { className: "vg-set-seg", role: "group" },
    ...values.map(([value, label]) => h("button", {
      key: value,
      type: "button",
      "aria-pressed": String((draft[key] ?? "") === value),
      onClick: () => set(key, value)
    }, label))
  );
  function skinSegment(draft2, set2) {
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
        onClick: () => set2("skin", value)
      }, label))
    );
  }
  return { row, numberInput, range, toggle, select, segment, skinSegment };
}

// src/ui/settings/status.js
function computeStatus({ dirty = 0, saveResult = null, check = null, credentials = "unknown" } = {}) {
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
  if (check?.state === "ok") {
    return { text: `合成可用 · ${check.provider}`, state: "verified", expandable: false, detail: [] };
  }
  if (check?.state === "fail") {
    return {
      text: `合成失败 · ${check.provider}${check.reason ? ` · ${check.reason}` : ""}`,
      state: "failed",
      expandable: false,
      detail: []
    };
  }
  if (credentials === "missing") return { text: "未配置", state: "unset", expandable: false, detail: [] };
  return { text: "已保存 · 未验证", state: "unverified", expandable: false, detail: [] };
}

// src/ui/settings/page.js
function createSettingsPage({ h, React, cards, speechOf }) {
  return function VoiceGlobalSettings() {
    const [draft, setDraft] = React.useState(() => loadSettings());
    const [status, setStatus] = React.useState(null);
    const [note, setNote] = React.useState("");
    const [microphones, setMicrophones] = React.useState([]);
    const [serviceCheck, setServiceCheck] = React.useState(null);
    const [savedDraft, setSavedDraft] = React.useState(() => loadSettings());
    const [serviceDirty, setServiceDirty] = React.useState(0);
    const [saveResult, setSaveResult] = React.useState(null);
    const [credentialState, setCredentialState] = React.useState("unknown");
    const [hint, setHint] = React.useState("");
    const [saving, setSaving] = React.useState(false);
    const serviceApi = React.useRef({});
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
        } catch (error) {
          if (!cancelled) setStatus({ available: false, error: String(error?.message ?? error) });
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []);
    const set = (key, value) => {
      setNote("");
      setDraft((current) => ({ ...current, [key]: value }));
    };
    const noteCheck = (result) => {
      setNote("");
      setServiceCheck(result);
    };
    const prefDirty = Object.keys({ ...draft, ...savedDraft }).filter((key) => !Object.is(draft[key], savedDraft[key])).length;
    const dirtyCount = prefDirty + serviceDirty;
    const save = async () => {
      if (saving) return;
      setSaving(true);
      setNote("");
      let result = { ok: true, total: 0, failures: [] };
      try {
        const run = serviceApi.current?.save;
        if (typeof run === "function") result = await run() ?? result;
        const next = saveSettings(draft);
        setDraft(next);
        setSavedDraft(next);
        appBus.emit(BUS.skinChanged);
        appBus.emit(BUS.settingsChanged);
        if (result.total > 0) {
          setSaveResult(result);
          if (result.ok) setServiceCheck(null);
        }
        if (result.failures.length === 0) {
          setNote(t("已保存", "Saved"));
          setTimeout(() => setNote(""), 1600);
        }
      } catch (error) {
        result = { ok: false, total: Math.max(1, result.total ?? 0), failures: [t("语音服务", "Speech service")] };
        setSaveResult(result);
        setHint(String(error?.message ?? error));
      } finally {
        setSaving(false);
      }
    };
    const statusLine = computeStatus({
      dirty: dirtyCount,
      saveResult,
      check: serviceCheck,
      credentials: credentialState
    });
    const controls = createControls({ h, draft, set });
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
      hint ? h("p", { className: "sp-hint", role: "status" }, hint) : null,
      h(
        "nav",
        { className: "sp-tabs", role: "tablist", "aria-label": t("设置分组", "Settings groups") },
        ...tabs.map(tabButton)
      ),
      h(
        "div",
        { className: "sp-body" },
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
            onCheck: noteCheck,
            onSaved: setSaveResult,
            onDirtyChange: setServiceDirty,
            onCredentialState: setCredentialState,
            onHint: setHint
          }) : null
        ),
        tab === "general" ? h(
          "div",
          { className: "vg-set" },
          h(cards.params, { key: "params", controls, draft, set }),
          h(cards.vad, { key: "vad", controls, draft, set }),
          h(cards.device, { key: "device", controls, draft, set, status, microphones })
        ) : null,
        tab === "advanced" ? h(
          "div",
          { className: "vg-set" },
          h(cards.advanced, { key: "advanced", controls, draft, set }),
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

// src/speech/selfcheck.js
var SELF_CHECK_TIMEOUT_MS = 15e3;
async function runSynthesisCheck({ speech, text = "测试", timeoutMs = SELF_CHECK_TIMEOUT_MS } = {}) {
  if (!speech || typeof speech.synthesize !== "function") {
    return { ok: false, reason: "语音服务还没挂载", code: "not-mounted" };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      controller.abort();
    } catch {
    }
  }, timeoutMs);
  const consume2 = async () => {
    const response = await speech.synthesize({ text }, controller.signal);
    let stream = response;
    if (response && typeof response === "object" && "ok" in response) {
      if (!response.ok) {
        const failure = response.error ?? {};
        const error = new Error(String(failure.code ?? "speech failure"));
        error.code = failure.code;
        error.details = failure.details ?? failure.data ?? {};
        throw error;
      }
      stream = response.value;
    }
    for await (const chunk of stream) {
      if (typeof chunk?.audio === "string" && chunk.audio !== "") return true;
      if (timedOut) break;
    }
    return false;
  };
  let timeoutTimer = null;
  try {
    const timeout = new Promise((_resolve, reject) => {
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch {
        }
        reject(Object.assign(new Error("timeout"), { code: "timeout" }));
      }, timeoutMs);
    });
    const gotAudio = await Promise.race([consume2(), timeout]);
    if (!gotAudio) return { ok: false, reason: "语音服务没有返回音频", code: "no-audio" };
    return { ok: true };
  } catch (error) {
    if (timedOut || error?.code === "timeout") return { ok: false, reason: "请求超时", code: "timeout" };
    const { code, details } = failureParts(error);
    const reason = failureReason(code, details) ?? (error?.message || "合成失败");
    return { ok: false, reason, code };
  } finally {
    clearTimeout(timeoutTimer);
    clearTimeout(timer);
    try {
      controller.abort();
    } catch {
    }
  }
}

// src/ui/settings/cards/speech.js
function createSpeechCard({ h, React, ctx, remoteService: remoteService2, speechOf }) {
  return function VoiceServiceSettings(props = {}) {
    const [catalog, setCatalog] = React.useState(null);
    const [credentials, setCredentials] = React.useState(null);
    const [deepseek, setDeepseek] = React.useState(null);
    const [formState, setFormState] = React.useState(null);
    const [providers, setProviders] = React.useState({ asrProvider: "", ttsProvider: "" });
    const [draft, setDraft] = React.useState({ apiKey: "", appId: "", accessToken: "" });
    const [failure, setFailure] = React.useState("");
    const [note, setNote] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [check, setCheck] = React.useState(null);
    const [checking, setChecking] = React.useState(false);
    const [dirtyCount, setDirtyCount] = React.useState(0);
    const formRef = React.useRef(null);
    const load = React.useCallback(async () => {
      setFailure("");
      const speech = speechOf() ?? remoteService2(ctx, "voiceSpeech");
      if (!speech) {
        setFailure(t(
          "语音服务还没挂载：重启一次应用，或检查插件是否启用。",
          "The speech service is not mounted: restart the app or check the plugin."
        ));
        return;
      }
      try {
        const next = unwrap(await speech.catalog(new AbortController().signal));
        setCatalog(next);
        const defaults = {
          asrProvider: next.asrProvider ?? "deepseek",
          ttsProvider: next.ttsProvider ?? "deepseek"
        };
        const forms = ctx.get?.("configForms");
        let saved2 = null;
        let snapshot = null;
        if (forms && next.settingsNamespace) {
          const form = forms.get(next.settingsNamespace);
          formRef.current = form;
          snapshot = form.getSnapshot();
          setFormState(snapshot);
          if (snapshot.status === "ready" && snapshot.value) {
            saved2 = {
              asrProvider: snapshot.value.asrProvider ?? defaults.asrProvider,
              ttsProvider: snapshot.value.ttsProvider ?? defaults.ttsProvider,
              speaker: snapshot.value.speaker ?? next.voice?.speaker ?? ""
            };
          }
        }
        setProviders(saved2 ?? defaults);
        const remote = ctx.remote;
        if (next.credentialRefs && remote?.credentials) {
          try {
            const refs = [...Object.values(next.credentialRefs), CREDENTIAL_REFS.deepseekApiKey];
            const response = await remote.credentials.describe(refs);
            if (response?.ok) {
              const infos = response.value;
              const known = infos[CREDENTIAL_REFS.deepseekApiKey];
              setDeepseek(known && typeof known.configured === "boolean" ? known.configured : null);
              const doubaoReady = infos[next.credentialRefs.apiKey]?.configured === true || infos[next.credentialRefs.appId]?.configured === true || infos[next.credentialRefs.accessToken]?.configured === true;
              const deepseekReady = known?.configured === true;
              props.onCredentialState?.(doubaoReady || deepseekReady ? "configured" : "missing");
              setCredentials({
                apiKey: { ref: next.credentialRefs.apiKey, ...infos[next.credentialRefs.apiKey] },
                appId: { ref: next.credentialRefs.appId, ...infos[next.credentialRefs.appId] },
                accessToken: { ref: next.credentialRefs.accessToken, ...infos[next.credentialRefs.accessToken] }
              });
            } else {
              setCredentials(null);
            }
          } catch {
            setCredentials(null);
          }
        }
      } catch (error) {
        setCatalog(null);
        setFailure(String(error?.message ?? error));
      }
    }, []);
    React.useEffect(() => {
      void load();
    }, [load]);
    const saved = Boolean(draft.apiKey || draft.appId || draft.accessToken);
    const save = async () => {
      if (busy) return { ok: true, total: 0, failures: [] };
      setNote("");
      setFailure("");
      setBusy(true);
      const failures = [];
      const savedDraft = { apiKey: "", appId: "", accessToken: "" };
      let total = 0;
      const failedKeys = [];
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
        const formValue = formState?.value;
        const chosen = { asrProvider: providers.asrProvider, ttsProvider: providers.ttsProvider };
        const changed = Boolean(formValue) && (chosen.asrProvider !== (formValue.asrProvider ?? "") || chosen.ttsProvider !== (formValue.ttsProvider ?? ""));
        if (changed) {
          total += 1;
          if (!formRef.current?.update) {
            failures.push(t("厂商", "provider"));
          } else {
            try {
              const accepted = await formRef.current.update({ ...formValue, ...chosen });
              if (!accepted) failures.push(t("厂商", "provider"));
            } catch {
              failures.push(t("厂商", "provider"));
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
          await load();
        }
        const result = { ok: failures.length === 0, total, failures };
        props.onSaved?.(result);
        return result;
      } catch (error) {
        setFailure(String(error?.message ?? error));
        const result = { ok: false, total: Math.max(1, total), failures: [t("语音服务", "Speech service")] };
        props.onSaved?.(result);
        return result;
      } finally {
        setBusy(false);
      }
    };
    const runCheck = async () => {
      if (checking || busy) return;
      const speech = speechOf() ?? remoteService2(ctx, "voiceSpeech");
      const label = providers.ttsProvider === "doubao" ? t("豆包", "Doubao") : "DeepSeek";
      setChecking(true);
      setCheck(null);
      try {
        const result = await runSynthesisCheck({ speech });
        const next = result.ok ? { state: "ok", provider: label } : { state: "fail", provider: label, reason: result.reason || t("未知原因", "unknown reason") };
        setCheck(next);
        props.onCheck?.(next);
      } finally {
        setChecking(false);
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
      }, t("DeepSeek", "DeepSeek"))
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
      const providerChanges = formState?.value ? (providers.asrProvider !== formState.value.asrProvider ? 1 : 0) + (providers.ttsProvider !== formState.value.ttsProvider ? 1 : 0) : 0;
      const credentialChanges = [draft.apiKey, draft.appId, draft.accessToken].filter(Boolean).length;
      const count = providerChanges + credentialChanges;
      setDirtyCount(count);
      props.onDirtyChange?.(count);
    });
    React.useEffect(() => {
      if (props.api) props.api.save = save;
    });
    const apiKeyConfigured = credentials?.apiKey?.configured === true;
    const providerLabel = providers.ttsProvider === "doubao" ? t("豆包", "Doubao") : "DeepSeek";
    const resultState = check?.state ?? "idle";
    const resultStatus = checking ? t("测试中…", "Testing…") : check === null ? t("未验证", "Not verified") : check.state === "ok" ? t("可用", "Works") : t("失败", "Failed");
    return h(
      "div",
      { style: { display: "grid", gap: 12 } },
      // Card 1: service status + self-check.
      h(
        "section",
        { className: "sp-card" },
        h(
          "div",
          { className: "sp-card-head" },
          h("h3", null, t("服务状态", "Service status")),
          h(
            "span",
            { className: "sp-card-note" },
            t("豆包 · 控制台 API Key", "Doubao · console API key"),
            " · ",
            h(
              "span",
              { className: "sp-tag", "data-ok": String(apiKeyConfigured) },
              apiKeyConfigured ? t("已配置", "Configured") : t("未配置", "Not configured")
            )
          )
        ),
        h(
          "div",
          { className: "sp-check" },
          h(
            "div",
            { className: "sp-check-head" },
            h(
              "div",
              { className: "sp-check-copy" },
              h("b", null, t("自检", "Self-check")),
              h("p", null, t(
                "会说一句 1 秒的测试语音。会消耗一次合成额度。",
                "Speaks a one-second test sentence. Uses one synthesis request."
              ))
            ),
            h("button", {
              type: "button",
              className: "sp-btn primary sm",
              disabled: checking || busy,
              onClick: () => void runCheck()
            }, checking ? t("测试中…", "Testing…") : t("试一句", "Try it"))
          ),
          h(
            "ul",
            { className: "sp-results" },
            h(
              "li",
              { className: "sp-result", "data-state": resultState },
              h("span", { className: "sp-ic" }, check?.state === "ok" ? "✓" : check?.state === "fail" ? "✕" : "–"),
              h(
                "div",
                { className: "sp-result-main" },
                h(
                  "div",
                  { className: "sp-result-line" },
                  h("b", null, t("合成", "Synthesis")),
                  h("span", null, resultStatus),
                  h("em", null, providerLabel),
                  check?.state === "fail" && check.reason ? h("i", null, check.reason) : null
                )
              )
            ),
            h(
              "li",
              { className: "sp-result", "data-state": "idle" },
              h("span", { className: "sp-ic" }, "–"),
              h(
                "div",
                { className: "sp-result-main" },
                h(
                  "div",
                  { className: "sp-result-line" },
                  h("b", null, t("识别", "Recognition")),
                  h("span", null, t("0.11.0 提供", "Coming in 0.11.0")),
                  h("em", null, t("需要 Key 与一段录音", "Needs a key and a recording"))
                )
              )
            )
          )
        )
      ),
      // Card 2: providers and credentials.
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
              title: t("Harness 设置 → 凭据 → DEEPSEEK_API_KEY", "Harness settings → Credentials → DEEPSEEK_API_KEY"),
              onClick: (event) => {
                event.preventDefault();
                try {
                  void globalThis.navigator?.clipboard?.writeText?.(CREDENTIAL_REFS.deepseekApiKey);
                  props.onHint?.(t(
                    `已复制 ${CREDENTIAL_REFS.deepseekApiKey}，去 Harness 设置 → 凭据粘贴。`,
                    `Copied ${CREDENTIAL_REFS.deepseekApiKey}; paste it under Harness settings → Credentials.`
                  ));
                } catch {
                  props.onHint?.(t(
                    `去 Harness 设置 → 凭据，填入 ${CREDENTIAL_REFS.deepseekApiKey}。`,
                    `Open Harness settings → Credentials and fill ${CREDENTIAL_REFS.deepseekApiKey}.`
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
  return function ParamsCard({ controls, draft, set, status, microphones }) {
    const { row, skinSegment, toggle, range } = controls;
    return h(
      "section",
      { className: "vg-set-card" },
      h(
        "div",
        { className: "vg-set-card-head" },
        t("通话参数", "Call preferences"),
        h("span", { className: "sub" }, t("存在本机浏览器", "Stored in this browser"))
      ),
      row(
        "skin",
        t("外观皮肤", "Skin"),
        null,
        skinSegment(draft, set),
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
          onChange: (event) => set("hotkey", event.target.value)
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
  return function VadCard({ controls, draft, set, status, microphones }) {
    const { row, numberInput } = controls;
    return h(
      "section",
      { className: "vg-set-card" },
      h("div", { className: "vg-set-card-head" }, t("断句与打断", "Turn taking")),
      row(
        "silenceMs",
        t("断句静音", "End-of-speech silence"),
        null,
        numberInput("silenceMs", { min: 300, max: 4e3, step: 50 }),
        `${draft.silenceMs} ms`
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
  return function DeviceCard({ controls, draft, set, status, microphones }) {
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
  return function AdvancedCard({ controls, draft, set, status, microphones }) {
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
            onChange: (event) => set("sessionTitle", event.target.value)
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
            onChange: (event) => set("agentPreset", event.target.value)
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
              onChange: (event) => set("maxSpokenSentences", Number(event.target.value))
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
          t("0 = 等句号", "0 = wait for a full stop"),
          numberInput("firstChunkChars", { min: 0, max: 80, step: 2 }),
          t("字", "chars")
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
    } catch (error) {
      trace(`session:preset-unsupported ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`);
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
  } catch (error) {
    trace(`session:retain-failed ${String(error?.code ?? error?.message ?? error).slice(0, 120)}`);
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
    channel.sessionPromise = channel.openSession(token).catch((error) => {
      channel.sessionPromise = null;
      throw error;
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
    speakerMuted: false
  });
  try {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(t("这个界面拿不到麦克风：请用桌面端或 HTTPS 打开", "Microphone unavailable: use the desktop app or an HTTPS origin"));
    }
    await channel.openMicrophone();
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const friendly = name === "NotAllowedError" ? new Error(t(
      "麦克风没有授权：打开「系统设置 → 隐私与安全性 → 麦克风」，勾选 DeepSeek Harness，然后点重试",
      "Microphone not allowed: enable DeepSeek Harness under System Settings → Privacy & Security → Microphone, then retry"
    )) : name === "NotFoundError" || name === "OverconstrainedError" ? new Error(t(
      "没找到可用的麦克风：检查设备连接，或在设置 → 语音频道里换成系统默认",
      "No microphone found: check the device, or pick System default under Settings → Voice channel"
    )) : error;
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
      const error = new Error(t(
        "等了 3 秒仍没有语音服务。到设置 → 插件确认语音频道已启用，再重试这次通话。",
        "No speech service appeared after 3 s. In Settings → Plugins, make sure the voice channel is enabled, then retry the call."
      ));
      error.code = "speech-not-mounted";
      error.details = { stage: "speech", waitedMs: 3e3 };
      throw error;
    }
    let next;
    try {
      next = unwrap(await speech.catalog(new AbortController().signal));
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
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
  } catch (error) {
    if (token.isStale()) return;
    channel.report("speech", error);
    await channel.stop(true, false);
    return;
  }
  if (token.isStale()) return;
  channel.fillerPhrase = channel.pickFillerPhrase();
  void channel.primePhrase(channel.fillerText());
  try {
    await sessionLeg;
  } catch (error) {
    if (token.isStale()) return;
    channel.report("session", error);
    await channel.stop(true, false);
  }
}
function report(channel, stage, error) {
  console.error(`[voice-global] ${stage} failed`, error);
  const failure = describeFailure(stage, error);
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
  } catch (error) {
    trace(`presence:failed ${String(error?.message ?? error).slice(0, 80)}`);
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
  const file = path === "" ? "" : path.split("/").pop();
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
  const text = file === "" ? label : `${label} ${file}`;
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
      channel.update({ phase: channel.speaker?.playing ? "speaking" : "listening", activity: "" });
    } else if (event.type === "turn/end" || event.type === "turn/failed") {
      channel.flushReply();
      channel.update({ activity: "" });
    }
  }
  if (settled && channel.speaker?.playing) channel.enterSpeaking();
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
  if (!channel.speaker?.playing) channel.update({ phase: "listening" });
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
async function withDeadline(channel, promise, ms, fallback) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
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
    } catch (error) {
      if (token.isStale()) return;
      channel.report("session", error);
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
  } catch (error) {
    channel.asrAbort = null;
    if (token.isStale()) return;
    channel.stopWaitClock();
    channel.awaiting = false;
    channel.turnOpen = false;
    channel.clearFiller();
    channel.closeTurn();
    channel.report("asr", error);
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
  const promise = (async () => {
    try {
      const result = unwrap(await speech.transcribe({ wavBase64: wavOfFrames(frames, channel.deviceRate || 48e3) }, controller.signal));
      const text = String(result?.text ?? "").trim();
      trace(`asr:speculated ${Date.now() - startedAt}ms ${text ? "hit" : "empty"}`);
      return text;
    } catch {
      return "";
    }
  })();
  channel.speculation = { controller, promise, startedAt };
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
    const makeSettingsPage = (ctx) => createSettingsPage({
      h,
      React,
      speechOf: () => speechHolder.service,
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
          speakerMuted: false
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
      report(stage, error) {
        return report(this, stage, error);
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
        if (globalThis.localStorage?.getItem(STORAGE.debug) === "1") {
          globalThis.__vgChannel = globalChannel;
        }
        const channelFor = (sessionId) => {
          if (typeof sessionId !== "string" || sessionId === "") return globalChannel;
          let own = channels.get(sessionId);
          if (own === void 0) {
            own = new VoiceChannel(ctx);
            channels.set(sessionId, own);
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
          } catch (error) {
            composerAttempts += 1;
            const message = String(error?.message ?? error);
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
        const reportEntryFailure = (error) => {
          clearTimeout(entryTimer);
          trace(`sidebar:failed ${String(error?.message ?? error).slice(0, 80)}`);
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
            } catch (error) {
              reportEntryFailure(error);
              return () => {
              };
            }
          });
        } catch (error) {
          reportEntryFailure(error);
        }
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
          } catch (error) {
            trace(`${label}:pending ${String(error?.message ?? error).slice(0, 60)}`);
          }
        }
        const SettingsPage = makeSettingsPage(ctx);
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
          describeFailure,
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
