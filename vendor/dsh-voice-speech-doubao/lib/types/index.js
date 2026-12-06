var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
/** Authenticated Doubao speech operations for optional browser voice calls. */
import { Context } from '@deepseek-ai/cordis';
import { credentialRef } from '@deepseek-ai/dsh-credentials';
import z from '@deepseek-ai/schemastery';
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { recognize, recordingPcm, SpeechProviderFailure, synthesizePcm } from "./protocol.js";
import { deepseekRecognize, deepseekSynthesize } from "./deepseek.js";
import { voicePreferences, voiceSpeakers } from "./preferences.js";
let VoiceSpeechDoubao = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _catalog_decorators;
    let _transcribe_decorators;
    let _synthesize_decorators;
    return class VoiceSpeechDoubao extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _catalog_decorators = [Remote];
            _transcribe_decorators = [Remote];
            _synthesize_decorators = [Remote({ mode: 'stream' })];
            __esDecorate(this, null, _catalog_decorators, { kind: "method", name: "catalog", static: false, private: false, access: { has: obj => "catalog" in obj, get: obj => obj.catalog }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _transcribe_decorators, { kind: "method", name: "transcribe", static: false, private: false, access: { has: obj => "transcribe" in obj, get: obj => obj.transcribe }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _synthesize_decorators, { kind: "method", name: "synthesize", static: false, private: false, access: { has: obj => "synthesize" in obj, get: obj => obj.synthesize }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        config = __runInitializers(this, _instanceExtraInitializers);
        static inject = ['credentials', 'typert'];
        static Config = z.object({
            asrProvider: z.union(['deepseek', 'doubao']).default('deepseek').volatile(),
            ttsProvider: z.union(['deepseek', 'doubao']).default('deepseek').volatile(),
            deepseekSpeaker: z.union(['stella', 'tide']).default('stella').volatile(),
            deepseekApiKeyEnv: z.string().role('credential-ref').default('DEEPSEEK_API_KEY'),
            deepseekAsrUrl: z.string().default('https://api.deepseek.com/v1/tools/asr'),
            deepseekTtsUrl: z.string().default('wss://api.deepseek.com/v1/tools/tts'),
            asrUrl: z.string().default('wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream'),
            ttsUrl: z.string().default('https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse'),
            asrResourceId: z.string().min(1).default('volc.seedasr.sauc.duration'),
            ttsResourceId: z.string().min(1).default('seed-tts-2.0'),
            speaker: z.string().min(1).default('zh_female_xiaohe_uranus_bigtts').volatile(),
            speechRate: z.number().step(1).min(-50).max(100).default(0).volatile(),
            pitch: z.number().step(1).min(-12).max(12).default(0).volatile(),
            style: z.union(['natural', 'gentle', 'lively']).default('natural').volatile(),
            sampleRate: z.union([24000, 16000, 48000]).default(24000),
            apiKeyEnv: z.string().role('credential-ref').default('SPEECH_API_KEY'),
            appIdEnv: z.string().role('credential-ref').default('SPEECH_APP_ID'),
            accessTokenEnv: z.string().role('credential-ref').default('SPEECH_ACCESS_TOKEN'),
            timeoutMs: z.natural().min(1).max(2147483647).default(60000),
            maxAudioBytes: z.natural().min(46).default(1024 * 1024),
            maxSynthesisBytes: z.natural().min(2).default(8 * 1024 * 1024),
            maxProviderFrameBytes: z.natural().min(128).default(1024 * 1024),
            maxTextLength: z.natural().min(1).default(600),
            silenceMs: z.natural().min(100).default(650),
            maxUtteranceMs: z.natural().min(300).default(15000),
            threshold: z.number().min(0.001).max(1).default(0.012).volatile(),
            minSpeechMs: z.natural().max(1000).default(200).volatile(),
        });
        lifetime = new AbortController();
        pending = new Map();
        settingsNamespace;
        constructor(ctx, config) {
            super(ctx, 'voiceSpeech');
            this.config = config;
            this.settingsNamespace = ctx.fiber.entry?.options.id;
            credentialRef(config.deepseekApiKeyEnv);
            this.validateUrl(config.deepseekAsrUrl, 'https:', 'http:');
            this.validateUrl(config.deepseekTtsUrl, 'wss:', 'ws:');
            credentialRef(config.apiKeyEnv);
            credentialRef(config.appIdEnv);
            credentialRef(config.accessTokenEnv);
            this.validateUrl(config.asrUrl, 'wss:', 'ws:');
            this.validateUrl(config.ttsUrl, 'https:', 'http:');
            this.validatePreferences(config);
            ctx.on('internal/config', (fiber, next) => {
                const raw = next();
                if (fiber === ctx.fiber)
                    this.validatePreferences(VoiceSpeechDoubao.Config(raw));
                return raw;
            });
            ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)); });
            ctx.effect(() => async () => {
                this.lifetime.abort(new Error('Doubao voice service unloaded'));
                await Promise.all(this.pending.values());
            });
        }
        /**
         * Read recording and playback preferences without starting provider requests.
         * @param signal - caller cancellation for this Remote request.
         * @returns safe browser settings; credential values are never included.
         */
        catalog(signal) {
            signal.throwIfAborted();
            this.lifetime.signal.throwIfAborted();
            const { sampleRate, silenceMs, maxUtteranceMs, maxTextLength } = this.config;
            const voice = this.savedVoice();
            const settingsNamespace = this.settingsNamespace;
            return { credentialRefs: { apiKey: this.config.apiKeyEnv, appId: this.config.appIdEnv, accessToken: this.config.accessTokenEnv }, asrProvider: this.config.asrProvider.get(), ttsProvider: this.config.ttsProvider.get(), deepseekSpeaker: this.config.deepseekSpeaker.get(), voice, voices: voiceSpeakers(voice.speaker), sampleRate: this.config.ttsProvider.get() === 'deepseek' ? 24000 : sampleRate, silenceMs, maxUtteranceMs,
                threshold: this.config.threshold.get(), minSpeechMs: this.config.minSpeechMs.get(), maxTextLength,
                ...settingsNamespace === undefined ? {} : { settingsNamespace } };
        }
        /**
         * Transcribe one complete WAV recording without submitting to an Agent.
         * @param request - canonical base64 16 kHz mono PCM16 WAV.
         * @param signal - caller cancellation; settlement waits for transport cleanup.
         * @returns final recognized text, empty when no speech was recognized.
         */
        async transcribe(request, signal) {
            const operation = this.begin(signal);
            try {
                let pcm;
                try {
                    pcm = recordingPcm(request.wavBase64, this.config.maxAudioBytes, this.config.maxUtteranceMs);
                }
                catch (_invalidRecording) {
                    throw new RemoteError('voice-speech/invalid-request', 'Record a shorter 16 kHz mono PCM16 WAV and try again.', { reason: 'audio' });
                }
                if (this.config.asrProvider.get() === 'deepseek') {
                    const headers = await this.deepseekAuth('asr');
                    const text = await deepseekRecognize(Buffer.from(request.wavBase64, 'base64'), this.config.deepseekAsrUrl, headers, this.config.maxProviderFrameBytes, this.config.maxTextLength, operation.signal);
                    return { text };
                }
                const headers = await this.auth('asr');
                operation.signal.throwIfAborted();
                const text = await recognize(pcm, { url: this.config.asrUrl, headers, resourceId: this.config.asrResourceId,
                    maxFrameBytes: this.config.maxProviderFrameBytes, maxTextLength: this.config.maxTextLength }, operation.signal);
                return { text };
            }
            catch (error) {
                throw this.failure(error, 'asr', operation.signal, signal);
            }
            finally {
                operation.finish();
            }
        }
        /**
         * Stream consecutive PCM16 little-endian mono audio chunks for one sentence.
         * @param request - plain text with optional one-request preview preferences.
         * @param signal - caller cancellation; stops and joins the upstream request.
         * @returns base64 audio chunks; a failure after output leaves partial audio.
         */
        async *synthesize(request, signal) {
            const operation = this.begin(signal);
            const chunks = [];
            let notify = () => { };
            const state = { done: false };
            const producer = (async () => {
                try {
                    const text = request.text.trim();
                    if (!text || Array.from(text).length > this.config.maxTextLength) {
                        throw new RemoteError('voice-speech/invalid-request', 'Use a shorter nonempty sentence for speech synthesis.', { reason: 'text' });
                    }
                    let voice;
                    try {
                        voice = voicePreferences(request.voice ?? this.savedVoice(), this.config.speaker.get());
                    }
                    catch (_invalidVoice) {
                        throw new RemoteError('voice-speech/invalid-request', 'Choose a supported voice, delivery style, speech rate, and pitch.', { reason: 'voice' });
                    }
                    const emit = (audio) => { chunks.push({ audio: audio.toString('base64'), sampleRate: 24000 }); notify(); };
                    if (this.config.ttsProvider.get() === 'deepseek') {
                        const speaker = request.deepseekSpeaker ?? this.config.deepseekSpeaker.get();
                        if (speaker !== 'stella' && speaker !== 'tide')
                            throw new RemoteError('voice-speech/invalid-request', 'Choose a supported voice.', { reason: 'voice' });
                        await deepseekSynthesize(text, speaker, this.config.deepseekTtsUrl, await this.deepseekAuth('tts'), this.config.maxSynthesisBytes, operation.signal, emit);
                        return;
                    }
                    const headers = await this.auth('tts');
                    operation.signal.throwIfAborted();
                    await synthesizePcm(text, { url: this.config.ttsUrl, headers, resourceId: this.config.ttsResourceId,
                        voice, sampleRate: this.config.sampleRate, maxFrameBytes: this.config.maxProviderFrameBytes,
                        maxAudioBytes: this.config.maxSynthesisBytes }, operation.signal, (audio) => {
                        chunks.push({ audio: audio.toString('base64'), sampleRate: this.config.sampleRate });
                        notify();
                    });
                }
                catch (error) {
                    state.failure = this.failure(error, 'tts', operation.signal, signal);
                }
                finally {
                    state.done = true;
                    notify();
                    operation.finish();
                }
            })();
            try {
                while (true) {
                    if (operation.signal.aborted)
                        throw this.failure(operation.signal.reason, 'tts', operation.signal, signal);
                    const chunk = chunks.shift();
                    if (chunk) {
                        yield chunk;
                        continue;
                    }
                    if (state.done)
                        break;
                    await new Promise((resolve) => { notify = resolve; });
                }
                if (state.failure !== undefined)
                    throw state.failure;
            }
            finally {
                operation.controller.abort(new Error('Voice synthesis reader closed'));
                await producer;
            }
        }
        savedVoice(config = this.config) {
            return { speaker: config.speaker.get(), speechRate: config.speechRate.get(), pitch: config.pitch.get(), style: config.style.get() };
        }
        validatePreferences(config) {
            voicePreferences(this.savedVoice(config), config.speaker.get());
            if (config.minSpeechMs.get() > config.maxUtteranceMs)
                throw new Error('minSpeechMs must not exceed maxUtteranceMs');
        }
        begin(signal) {
            signal.throwIfAborted();
            this.lifetime.signal.throwIfAborted();
            const controller = new AbortController();
            const done = Promise.withResolvers();
            this.pending.set(controller, done.promise);
            const timer = setTimeout(() => { controller.abort(new DOMException('Speech request timed out', 'TimeoutError')); }, this.config.timeoutMs);
            return {
                controller, signal: AbortSignal.any([signal, controller.signal, this.lifetime.signal]),
                finish: () => { clearTimeout(timer); this.pending.delete(controller); done.resolve(); },
            };
        }
        async deepseekAuth(operation) {
            const key = await this.ctx.credentials.resolve(credentialRef(this.config.deepseekApiKeyEnv));
            if (!key?.value)
                throw new RemoteError('voice-speech/missing-credentials', 'Configure your DeepSeek API key in Harness credentials.', { operation });
            return { Authorization: `Bearer ${key.value}` };
        }
        async auth(operation) {
            const key = await this.ctx.credentials.resolve(credentialRef(this.config.apiKeyEnv));
            if (key?.value)
                return { 'X-Api-Key': key.value };
            const [app, token] = await Promise.all([
                this.ctx.credentials.resolve(credentialRef(this.config.appIdEnv)),
                this.ctx.credentials.resolve(credentialRef(this.config.accessTokenEnv)),
            ]);
            if (!app?.value || !token?.value) {
                throw new RemoteError('voice-speech/missing-credentials', 'Configure speech credentials and enable the selected Doubao ASR and TTS resources.', { operation });
            }
            return { [operation === 'asr' ? 'X-Api-App-Key' : 'X-Api-App-Id']: app.value, 'X-Api-Access-Key': token.value };
        }
        failure(error, operation, signal, caller) {
            if (caller.aborted)
                return caller.reason instanceof Error ? caller.reason : new Error('Speech request cancelled');
            if (this.lifetime.signal.aborted)
                return new Error('Doubao voice service unloaded');
            if (signal.aborted)
                return new RemoteError('voice-speech/provider-failed', 'Speech service timed out. Try a shorter utterance or sentence.', { operation, reason: 'timeout' });
            if (error instanceof RemoteError)
                return error;
            const reason = error instanceof SpeechProviderFailure ? error.reason : 'network';
            return new RemoteError('voice-speech/provider-failed', 'Speech service failed. Check the configured credentials, resource access, and network before retrying.', { operation, reason });
        }
        validateUrl(value, secure, local) {
            const url = new URL(value);
            if (url.username || url.password || url.hash || (url.protocol !== secure
                && !(url.protocol === local && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
                throw new Error(`Doubao voice URL must use ${secure} or a loopback ${local} address without URL credentials`);
            }
        }
    };
})();
/** Speech audio is transient; the Client owns ordinary Session text submission. */
export default VoiceSpeechDoubao;
