import "@deepseek-ai/cordis";
import { credentialRef } from "@deepseek-ai/dsh-credentials";
import z from "@deepseek-ai/schemastery";
import { Remote, RemoteError, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import WebSocket from "ws";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z as z$1 } from "zod";
// lib/types/preferences.js
/** Verified Seed TTS 2.0 speakers and complete request-local preference validation. */
const speakers = [
	{
		speaker: "zh_female_xiaohe_uranus_bigtts",
		name: "小何 2.0"
	},
	{
		speaker: "zh_female_vv_uranus_bigtts",
		name: "Vivi 2.0"
	},
	{
		speaker: "zh_male_m191_uranus_bigtts",
		name: "云舟 2.0"
	},
	{
		speaker: "zh_male_taocheng_uranus_bigtts",
		name: "小天 2.0"
	}
];
const preferenceSchema = z$1.object({
	speaker: z$1.string().min(1),
	speechRate: z$1.number().int().min(-50).max(100),
	pitch: z$1.number().int().min(-12).max(12),
	style: z$1.enum([
		"natural",
		"gentle",
		"lively"
	])
});
/**
* Describe compatible built-in speakers and the deployment's own selected speaker.
* @param configuredSpeaker - saved custom speaker, when outside the verified presets.
* @returns detached choices; unverified speakers expose natural delivery only.
*/
function voiceSpeakers(configuredSpeaker) {
	const choices = speakers.map((voice) => ({
		...voice,
		styles: [
			"natural",
			"gentle",
			"lively"
		]
	}));
	if (!choices.some((voice) => voice.speaker === configuredSpeaker)) choices.push({
		speaker: configuredSpeaker,
		name: configuredSpeaker,
		styles: ["natural"]
	});
	return choices;
}
/**
* Validate complete preferences and the selected speaker's instruction capability.
* @param value - preview JSON or resolved saved preferences.
* @param configuredSpeaker - deployment-owned custom speaker admitted alongside presets.
* @returns detached validated preferences; incompatible styles or unknown speakers throw.
*/
function voicePreferences(value, configuredSpeaker) {
	const voice = preferenceSchema.parse(value);
	if (!voiceSpeakers(configuredSpeaker).find((item) => item.speaker === voice.speaker)?.styles.includes(voice.style)) throw new Error("Unsupported speech voice or delivery style");
	return voice;
}
/**
* Resolve a fixed instruction preset without modifying the text to be spoken.
* @param style - validated speaker-compatible style.
* @returns no instruction for natural delivery, otherwise the provider's first context instruction.
*/
function voiceInstruction(style) {
	switch (style) {
		case "natural": return;
		case "gentle": return "请用轻柔、温和的语气说话。";
		case "lively": return "请用轻快、有活力的语气说话。";
	}
}
// lib/types/protocol.js
/** Bounded Doubao ASR framing and SSE audio decoding; credential values never enter failures. */
/** Expected upstream failure, translated to the public Remote failure by its service. */
var SpeechProviderFailure = class extends Error {
	reason;
	/** @param reason - stable upstream failure category without response or credential contents. */
	constructor(reason) {
		super(`Speech service ${reason} failure`);
		this.reason = reason;
	}
};
/**
* Validate a canonical browser recording before allocating provider resources.
* @param encoded - complete WAV encoded as canonical base64.
* @param maxBytes - maximum admitted decoded recording bytes.
* @param maxDurationMs - maximum recording duration in milliseconds.
* @returns PCM16 little-endian mono samples at 16 kHz, sharing the decoded buffer.
*/
function recordingPcm(encoded, maxBytes, maxDurationMs) {
	if (!encoded || encoded.length > Math.ceil(maxBytes / 3) * 4) throw new Error("Invalid WAV size");
	const bytes = Buffer.from(encoded, "base64");
	if (bytes.length > maxBytes || bytes.toString("base64") !== encoded || bytes.length < 46) throw new Error("Invalid WAV encoding");
	const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if ([
		[0, "RIFF"],
		[8, "WAVE"],
		[12, "fmt "],
		[36, "data"]
	].some(([offset, text]) => bytes.toString("ascii", offset, offset + text.length) !== text) || header.getUint32(4, true) !== bytes.length - 8 || header.getUint32(16, true) !== 16 || header.getUint16(20, true) !== 1 || header.getUint16(22, true) !== 1 || header.getUint32(24, true) !== 16e3 || header.getUint32(28, true) !== 32e3 || header.getUint16(32, true) !== 2 || header.getUint16(34, true) !== 16 || header.getUint32(40, true) !== bytes.length - 44 || (bytes.length - 44) % 2 !== 0 || (bytes.length - 44) / 32 > maxDurationMs) throw new Error("Invalid PCM WAV recording");
	return bytes.subarray(44);
}
/**
* Encode one version-one gzip-compressed Doubao binary request.
* @param type - initial configuration or subsequent audio message.
* @param last - whether this audio message completes the recording.
* @param payload - JSON configuration or PCM audio bytes.
* @returns complete binary protocol frame.
*/
function asrFrame(type, last, payload) {
	const compressed = gzipSync(payload);
	const header = Buffer.from([
		17,
		type << 4 | (last ? 2 : 0),
		(type === 1 ? 16 : 0) | 1,
		0,
		0,
		0,
		0,
		0
	]);
	header.writeUInt32BE(compressed.length, 4);
	return Buffer.concat([header, compressed]);
}
const transcriptSchema = z$1.object({
	code: z$1.number().optional(),
	result: z$1.object({ text: z$1.string().optional() }).optional()
});
/**
* Decode one final-result ASR response, rejecting framing and decompression overflow.
* @param frame - complete provider binary message.
* @param maxBytes - maximum compressed frame and decompressed payload size.
* @returns completion flag and the current complete transcript.
*/
function asrResult(frame, maxBytes) {
	if (frame.length < 8 || frame.length > maxBytes || frame.readUInt8(0) >> 4 !== 1) throw new SpeechProviderFailure("protocol");
	const headerBytes = (frame.readUInt8(0) & 15) * 4;
	const type = frame.readUInt8(1) >> 4;
	const flags = frame.readUInt8(1) & 15;
	const serialization = frame.readUInt8(2) >> 4;
	const compression = frame.readUInt8(2) & 15;
	let offset = headerBytes + ((flags & 1) !== 0 ? 4 : 0);
	if (headerBytes < 4 || type !== 9 && type !== 15 || compression > 1 || serialization !== 1) throw new SpeechProviderFailure("protocol");
	if (type === 15) offset = headerBytes + 4;
	if (offset + 4 > frame.length) throw new SpeechProviderFailure("protocol");
	const size = frame.readUInt32BE(offset);
	offset += 4;
	if (offset + size !== frame.length) throw new SpeechProviderFailure("protocol");
	if (type === 15) throw new SpeechProviderFailure("rejected");
	let payload;
	try {
		const bytes = compression === 1 ? gunzipSync(frame.subarray(offset), { maxOutputLength: maxBytes }) : frame.subarray(offset);
		payload = JSON.parse(bytes.toString("utf8"));
	} catch (_invalidCompressedJson) {
		throw new SpeechProviderFailure("protocol");
	}
	const result = transcriptSchema.safeParse(payload);
	if (!result.success) throw new SpeechProviderFailure("protocol");
	if (result.data.code !== void 0 && result.data.code !== 0) throw new SpeechProviderFailure("rejected");
	return {
		last: (flags & 2) !== 0,
		text: result.data.result?.text ?? ""
	};
}
/**
* Recognize a completed recording; every exit joins the socket's close event.
* @param pcm - validated 16 kHz mono PCM16 audio.
* @param options - operation-local provider settings and credentials.
* @param signal - combined caller, deadline, and service lifetime.
* @returns final transcript, or an empty string when no speech was recognized.
*/
async function recognize(pcm, options, signal) {
	signal.throwIfAborted();
	const socket = new WebSocket(options.url, {
		headers: {
			...options.headers,
			"X-Api-Resource-Id": options.resourceId,
			"X-Api-Request-Id": randomUUID(),
			"X-Api-Connect-Id": randomUUID(),
			"X-Api-Sequence": "-1"
		},
		maxPayload: options.maxFrameBytes,
		perMessageDeflate: false,
		followRedirects: false
	});
	const closed = Promise.withResolvers();
	const result = Promise.withResolvers();
	const abort = () => {
		result.reject(signal.reason);
		socket.terminate();
	};
	socket.on("error", () => {
		result.reject(new SpeechProviderFailure("network"));
	});
	socket.on("close", () => {
		closed.resolve();
		result.reject(new SpeechProviderFailure("protocol"));
	});
	socket.on("unexpected-response", (_request, response) => {
		response.destroy();
		result.reject(new SpeechProviderFailure("rejected"));
		socket.terminate();
	});
	socket.on("open", () => {
		if (signal.aborted) {
			abort();
			return;
		}
		const settings = {
			user: { uid: "deepseek-honeycomb" },
			audio: {
				format: "pcm",
				rate: 16e3,
				bits: 16,
				channel: 1
			},
			request: {
				model_name: "bigmodel",
				enable_itn: true,
				enable_punc: true,
				result_type: "full"
			}
		};
		const send = (data) => {
			socket.send(data, (error) => {
				if (error) result.reject(new SpeechProviderFailure("network"));
			});
		};
		send(asrFrame(1, false, Buffer.from(JSON.stringify(settings))));
		for (let offset = 0; offset < pcm.length; offset += 16e3) send(asrFrame(2, offset + 16e3 >= pcm.length, pcm.subarray(offset, offset + 16e3)));
	});
	let text = "";
	socket.on("message", (data, binary) => {
		try {
			if (!binary) throw new SpeechProviderFailure("protocol");
			const parsed = asrResult(Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data), options.maxFrameBytes);
			if (parsed.text) text = parsed.text;
			if (Array.from(text).length > options.maxTextLength) throw new SpeechProviderFailure("protocol");
			if (parsed.last) result.resolve(text.trim());
		} catch (error) {
			result.reject(error);
		}
	});
	signal.addEventListener("abort", abort, { once: true });
	if (signal.aborted) abort();
	try {
		return await result.promise;
	} finally {
		signal.removeEventListener("abort", abort);
		if (socket.readyState !== WebSocket.CLOSED) socket.terminate();
		await closed.promise;
	}
}
const synthesisEvent = z$1.object({
	code: z$1.union([z$1.number(), z$1.string().regex(/^\d+$/).transform(Number)]).optional(),
	data: z$1.string().nullish()
});
/**
* Read PCM chunks until explicit provider completion; disconnects remain failures.
* @param text - validated sentence to synthesize.
* @param options - operation-local provider settings and credentials.
* @param signal - combined caller, deadline, and service lifetime.
* @param emit - synchronous consumer of consecutive complete PCM16 samples.
* @returns after successful completion or cancellation has closed the response.
*/
async function synthesizePcm(text, options, signal, emit) {
	const instruction = voiceInstruction(options.voice.style);
	const response = await fetch(options.url, {
		method: "POST",
		signal,
		redirect: "error",
		headers: {
			...options.headers,
			"X-Api-Resource-Id": options.resourceId,
			"X-Api-Request-Id": randomUUID(),
			"Content-Type": "application/json"
		},
		body: JSON.stringify({
			user: { uid: "deepseek-honeycomb" },
			req_params: {
				text,
				speaker: options.voice.speaker,
				audio_params: {
					format: "pcm",
					sample_rate: options.sampleRate,
					speech_rate: options.voice.speechRate
				},
				additions: JSON.stringify({
					post_process: { pitch: options.voice.pitch },
					...instruction === void 0 ? {} : { context_texts: [instruction] }
				})
			}
		})
	});
	if (!response.ok) {
		await response.body?.cancel();
		throw new SpeechProviderFailure("rejected");
	}
	if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
		await response.body?.cancel();
		throw new SpeechProviderFailure("protocol");
	}
	const frames = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({
		onError: "terminate",
		maxBufferSize: options.maxFrameBytes
	}));
	let audioBytes = 0;
	let leftover = Buffer.alloc(0);
	try {
		for await (const frame of frames) {
			signal.throwIfAborted();
			if (Buffer.byteLength(frame.data) > options.maxFrameBytes) throw new SpeechProviderFailure("protocol");
			let raw;
			try {
				raw = JSON.parse(frame.data);
			} catch (_invalidEventJson) {
				throw new SpeechProviderFailure("protocol");
			}
			const parsed = synthesisEvent.safeParse(raw);
			if (!parsed.success) throw new SpeechProviderFailure("protocol");
			const event = parsed.data;
			if (event.code !== void 0 && event.code !== 0 && event.code !== 2e7) throw new SpeechProviderFailure("rejected");
			if (event.data) {
				if (event.data.length > Math.ceil(options.maxAudioBytes / 3) * 4) throw new SpeechProviderFailure("protocol");
				const audio = Buffer.from(event.data, "base64");
				if (audio.toString("base64") !== event.data) throw new SpeechProviderFailure("protocol");
				audioBytes += audio.length;
				if (audioBytes > options.maxAudioBytes) throw new SpeechProviderFailure("protocol");
				const combined = leftover.length ? Buffer.concat([leftover, audio]) : audio;
				const even = combined.length - combined.length % 2;
				if (even) emit(combined.subarray(0, even));
				leftover = combined.subarray(even);
			}
			if (event.code === 2e7 || frame.event === "152") {
				if (!audioBytes || leftover.length) throw new SpeechProviderFailure("protocol");
				return;
			}
		}
		throw new SpeechProviderFailure("protocol");
	} catch (error) {
		signal.throwIfAborted();
		if (error instanceof SpeechProviderFailure) throw error;
		throw new SpeechProviderFailure("protocol");
	}
}
// lib/types/deepseek.js
/** DeepSeek speech transports with bounded responses and explicit synthesis completion. */
/** Upload a validated WAV and return its bounded final transcript. */
async function deepseekRecognize(wav, url, headers, maxBytes, maxText, signal) {
	signal.throwIfAborted();
	const body = new FormData();
	body.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "speech.wav");
	const response = await fetch(url, {
		method: "POST",
		headers,
		body,
		signal,
		redirect: "error"
	});
	if (!response.ok || !response.body) {
		await response.body?.cancel();
		throw new SpeechProviderFailure("rejected");
	}
	const reader = response.body.getReader();
	const parts = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			size += value.length;
			if (size > maxBytes) throw new SpeechProviderFailure("protocol");
			parts.push(value);
		}
		const result = JSON.parse(Buffer.concat(parts).toString("utf8"));
		if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string" || Array.from(result.text).length > maxText) throw new SpeechProviderFailure("protocol");
		return result.text;
	} finally {
		await reader.cancel();
		reader.releaseLock();
	}
}
/** Stream mono 24 kHz PCM, requiring a successful finish event before returning. */
async function deepseekSynthesize(text, speaker, endpoint, headers, maxBytes, signal, emit) {
	signal.throwIfAborted();
	const url = new URL(endpoint);
	url.searchParams.set("voice_id", speaker);
	url.searchParams.set("format", "pcm");
	await new Promise((resolve, reject) => {
		const socket = new WebSocket(url, {
			headers,
			maxPayload: maxBytes
		});
		let completed = false, total = 0, pending = Buffer.alloc(0), error;
		const fail = (reason) => {
			error ??= reason;
			socket.terminate();
		};
		const abort = () => {
			fail(signal.reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		socket.on("open", () => {
			if (signal.aborted) {
				abort();
				return;
			}
			socket.send(JSON.stringify({
				event: "text",
				text
			}));
			socket.send(JSON.stringify({ event: "finish_text" }));
		});
		socket.on("message", (data, binary) => {
			try {
				if (completed) throw new SpeechProviderFailure("protocol");
				const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
				if (binary) {
					total += bytes.length;
					if (total > maxBytes) throw new SpeechProviderFailure("protocol");
					const audio = Buffer.concat([pending, bytes]), count = audio.length - audio.length % 2;
					if (count) emit(audio.subarray(0, count));
					pending = audio.subarray(count);
				} else {
					const finish = JSON.parse(bytes.toString("utf8"));
					if (!finish || typeof finish !== "object" || !("event" in finish) || finish.event !== "finish" || !("code" in finish) || finish.code !== "success" || pending.length || total === 0) throw new SpeechProviderFailure("rejected");
					completed = true;
					socket.close();
				}
			} catch (failure) {
				fail(failure);
			}
		});
		socket.on("error", () => {
			fail(new SpeechProviderFailure("network"));
		});
		socket.on("close", () => {
			signal.removeEventListener("abort", abort);
			if (error) reject(error);
			else if (!completed) reject(new SpeechProviderFailure("protocol"));
			else resolve();
		});
		if (signal.aborted) abort();
	});
}
// lib/types/index.js
var __runInitializers = function(thisArg, initializers, value) {
	var useValue = arguments.length > 2;
	for (var i = 0; i < initializers.length; i++) value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
	return useValue ? value : void 0;
};
var __esDecorate = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
	function accept(f) {
		if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
		return f;
	}
	var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
	var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
	var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
	var _, done = false;
	for (var i = decorators.length - 1; i >= 0; i--) {
		var context = {};
		for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
		for (var p in contextIn.access) context.access[p] = contextIn.access[p];
		context.addInitializer = function(f) {
			if (done) throw new TypeError("Cannot add initializers after decoration has completed");
			extraInitializers.push(accept(f || null));
		};
		var result = (0, decorators[i])(kind === "accessor" ? {
			get: descriptor.get,
			set: descriptor.set
		} : descriptor[key], context);
		if (kind === "accessor") {
			if (result === void 0) continue;
			if (result === null || typeof result !== "object") throw new TypeError("Object expected");
			if (_ = accept(result.get)) descriptor.get = _;
			if (_ = accept(result.set)) descriptor.set = _;
			if (_ = accept(result.init)) initializers.unshift(_);
		} else if (_ = accept(result)) {
			if (kind === "field") initializers.unshift(_);
			else descriptor[key] = _;
		}
	}
	if (target) Object.defineProperty(target, contextIn.name, descriptor);
	done = true;
};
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
			_synthesize_decorators = [Remote({ mode: "stream" })];
			__esDecorate(this, null, _catalog_decorators, {
				kind: "method",
				name: "catalog",
				static: false,
				private: false,
				access: {
					has: (obj) => "catalog" in obj,
					get: (obj) => obj.catalog
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _transcribe_decorators, {
				kind: "method",
				name: "transcribe",
				static: false,
				private: false,
				access: {
					has: (obj) => "transcribe" in obj,
					get: (obj) => obj.transcribe
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			__esDecorate(this, null, _synthesize_decorators, {
				kind: "method",
				name: "synthesize",
				static: false,
				private: false,
				access: {
					has: (obj) => "synthesize" in obj,
					get: (obj) => obj.synthesize
				},
				metadata: _metadata
			}, null, _instanceExtraInitializers);
			if (_metadata) Object.defineProperty(this, Symbol.metadata, {
				enumerable: true,
				configurable: true,
				writable: true,
				value: _metadata
			});
		}
		config = __runInitializers(this, _instanceExtraInitializers);
		static inject = ["credentials", "typert"];
		static Config = z.object({
			asrProvider: z.union(["deepseek", "doubao"]).default("deepseek").volatile(),
			ttsProvider: z.union(["deepseek", "doubao"]).default("deepseek").volatile(),
			deepseekSpeaker: z.union(["stella", "tide"]).default("stella").volatile(),
			deepseekApiKeyEnv: z.string().role("credential-ref").default("DEEPSEEK_API_KEY"),
			deepseekAsrUrl: z.string().default("https://api.deepseek.com/v1/tools/asr"),
			deepseekTtsUrl: z.string().default("wss://api.deepseek.com/v1/tools/tts"),
			asrUrl: z.string().default("wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream"),
			ttsUrl: z.string().default("https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse"),
			asrResourceId: z.string().min(1).default("volc.seedasr.sauc.duration"),
			ttsResourceId: z.string().min(1).default("seed-tts-2.0"),
			speaker: z.string().min(1).default("zh_female_xiaohe_uranus_bigtts").volatile(),
			speechRate: z.number().step(1).min(-50).max(100).default(0).volatile(),
			pitch: z.number().step(1).min(-12).max(12).default(0).volatile(),
			style: z.union([
				"natural",
				"gentle",
				"lively"
			]).default("natural").volatile(),
			sampleRate: z.union([
				24e3,
				16e3,
				48e3
			]).default(24e3),
			apiKeyEnv: z.string().role("credential-ref").default("SPEECH_API_KEY"),
			appIdEnv: z.string().role("credential-ref").default("SPEECH_APP_ID"),
			accessTokenEnv: z.string().role("credential-ref").default("SPEECH_ACCESS_TOKEN"),
			timeoutMs: z.natural().min(1).max(2147483647).default(6e4),
			maxAudioBytes: z.natural().min(46).default(1048576),
			maxSynthesisBytes: z.natural().min(2).default(8388608),
			maxProviderFrameBytes: z.natural().min(128).default(1048576),
			maxTextLength: z.natural().min(1).default(600),
			silenceMs: z.natural().min(100).default(650),
			maxUtteranceMs: z.natural().min(300).default(15e3),
			threshold: z.number().min(.001).max(1).default(.012).volatile(),
			minSpeechMs: z.natural().max(1e3).default(200).volatile()
		});
		lifetime = new AbortController();
		pending = /* @__PURE__ */ new Map();
		settingsNamespace;
		constructor(ctx, config) {
			super(ctx, "voiceSpeech");
			this.config = config;
			this.settingsNamespace = ctx.fiber.entry?.options.id;
			credentialRef(config.deepseekApiKeyEnv);
			this.validateUrl(config.deepseekAsrUrl, "https:", "http:");
			this.validateUrl(config.deepseekTtsUrl, "wss:", "ws:");
			credentialRef(config.apiKeyEnv);
			credentialRef(config.appIdEnv);
			credentialRef(config.accessTokenEnv);
			this.validateUrl(config.asrUrl, "wss:", "ws:");
			this.validateUrl(config.ttsUrl, "https:", "http:");
			this.validatePreferences(config);
			ctx.on("internal/config", (fiber, next) => {
				const raw = next();
				if (fiber === ctx.fiber) this.validatePreferences(VoiceSpeechDoubao.Config(raw));
				return raw;
			});
			ctx.inject(["settings"], (child) => {
				child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
			});
			ctx.effect(() => async () => {
				this.lifetime.abort(/* @__PURE__ */ new Error("Doubao voice service unloaded"));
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
			return {
				credentialRefs: {
					apiKey: this.config.apiKeyEnv,
					appId: this.config.appIdEnv,
					accessToken: this.config.accessTokenEnv,
					deepseekApiKey: this.config.deepseekApiKeyEnv
				},
				asrProvider: this.config.asrProvider.get(),
				ttsProvider: this.config.ttsProvider.get(),
				deepseekSpeaker: this.config.deepseekSpeaker.get(),
				voice,
				voices: voiceSpeakers(voice.speaker),
				sampleRate: this.config.ttsProvider.get() === "deepseek" ? 24e3 : sampleRate,
				silenceMs,
				maxUtteranceMs,
				threshold: this.config.threshold.get(),
				minSpeechMs: this.config.minSpeechMs.get(),
				maxTextLength,
				...settingsNamespace === void 0 ? {} : { settingsNamespace }
			};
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
				} catch (_invalidRecording) {
					throw new RemoteError("voice-speech/invalid-request", "Record a shorter 16 kHz mono PCM16 WAV and try again.", { reason: "audio" });
				}
				if (this.config.asrProvider.get() === "deepseek") {
					const headers = await this.deepseekAuth("asr");
					return { text: await deepseekRecognize(Buffer.from(request.wavBase64, "base64"), this.config.deepseekAsrUrl, headers, this.config.maxProviderFrameBytes, this.config.maxTextLength, operation.signal) };
				}
				const headers = await this.auth("asr");
				operation.signal.throwIfAborted();
				return { text: await recognize(pcm, {
					url: this.config.asrUrl,
					headers,
					resourceId: this.config.asrResourceId,
					maxFrameBytes: this.config.maxProviderFrameBytes,
					maxTextLength: this.config.maxTextLength
				}, operation.signal) };
			} catch (error) {
				throw this.failure(error, "asr", operation.signal, signal);
			} finally {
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
			const provider = this.config.ttsProvider.get();
			if (provider !== "deepseek" && provider !== "doubao") throw new RemoteError("voice-speech/provider-failed", "Speech service provider is not supported.", {
				operation: "tts",
				reason: "protocol"
			});
			const operation = this.begin(signal);
			const chunks = [];
			let notify = () => {};
			const state = { done: false };
			const producer = (async () => {
				try {
					const text = request.text.trim();
					if (!text || Array.from(text).length > this.config.maxTextLength) throw new RemoteError("voice-speech/invalid-request", "Use a shorter nonempty sentence for speech synthesis.", { reason: "text" });
					let voice;
					try {
						voice = voicePreferences(request.voice ?? this.savedVoice(), this.config.speaker.get());
					} catch (_invalidVoice) {
						throw new RemoteError("voice-speech/invalid-request", "Choose a supported voice, delivery style, speech rate, and pitch.", { reason: "voice" });
					}
					const emit = (audio) => {
						chunks.push({
							audio: audio.toString("base64"),
							sampleRate: 24e3,
							provider
						});
						notify();
					};
					if (provider === "deepseek") {
						const speaker = request.deepseekSpeaker ?? this.config.deepseekSpeaker.get();
						if (speaker !== "stella" && speaker !== "tide") throw new RemoteError("voice-speech/invalid-request", "Choose a supported voice.", { reason: "voice" });
						await deepseekSynthesize(text, speaker, this.config.deepseekTtsUrl, await this.deepseekAuth("tts"), this.config.maxSynthesisBytes, operation.signal, emit);
						return;
					}
					const headers = await this.auth("tts");
					operation.signal.throwIfAborted();
					await synthesizePcm(text, {
						url: this.config.ttsUrl,
						headers,
						resourceId: this.config.ttsResourceId,
						voice,
						sampleRate: this.config.sampleRate,
						maxFrameBytes: this.config.maxProviderFrameBytes,
						maxAudioBytes: this.config.maxSynthesisBytes
					}, operation.signal, (audio) => {
						chunks.push({
							audio: audio.toString("base64"),
							sampleRate: this.config.sampleRate,
							provider
						});
						notify();
					});
				} catch (error) {
					state.failure = this.failure(error, "tts", operation.signal, signal, provider);
				} finally {
					state.done = true;
					notify();
					operation.finish();
				}
			})();
			try {
				while (true) {
					if (operation.signal.aborted) throw this.failure(operation.signal.reason, "tts", operation.signal, signal, provider);
					const chunk = chunks.shift();
					if (chunk) {
						yield chunk;
						continue;
					}
					if (state.done) break;
					await new Promise((resolve) => {
						notify = resolve;
					});
				}
				if (state.failure !== void 0) throw state.failure;
			} finally {
				operation.controller.abort(/* @__PURE__ */ new Error("Voice synthesis reader closed"));
				await producer;
			}
		}
		savedVoice(config = this.config) {
			return {
				speaker: config.speaker.get(),
				speechRate: config.speechRate.get(),
				pitch: config.pitch.get(),
				style: config.style.get()
			};
		}
		validatePreferences(config) {
			voicePreferences(this.savedVoice(config), config.speaker.get());
			if (config.minSpeechMs.get() > config.maxUtteranceMs) throw new Error("minSpeechMs must not exceed maxUtteranceMs");
		}
		begin(signal) {
			signal.throwIfAborted();
			this.lifetime.signal.throwIfAborted();
			const controller = new AbortController();
			const done = Promise.withResolvers();
			this.pending.set(controller, done.promise);
			const timer = setTimeout(() => {
				controller.abort(new DOMException("Speech request timed out", "TimeoutError"));
			}, this.config.timeoutMs);
			return {
				controller,
				signal: AbortSignal.any([
					signal,
					controller.signal,
					this.lifetime.signal
				]),
				finish: () => {
					clearTimeout(timer);
					this.pending.delete(controller);
					done.resolve();
				}
			};
		}
		async deepseekAuth(operation) {
			const key = await this.ctx.credentials.resolve(credentialRef(this.config.deepseekApiKeyEnv));
			if (!key?.value) throw new RemoteError("voice-speech/missing-credentials", "Configure your DeepSeek API key in Harness credentials.", { operation });
			return { Authorization: `Bearer ${key.value}` };
		}
		async auth(operation) {
			const key = await this.ctx.credentials.resolve(credentialRef(this.config.apiKeyEnv));
			if (key?.value) return { "X-Api-Key": key.value };
			const [app, token] = await Promise.all([this.ctx.credentials.resolve(credentialRef(this.config.appIdEnv)), this.ctx.credentials.resolve(credentialRef(this.config.accessTokenEnv))]);
			if (!app?.value || !token?.value) throw new RemoteError("voice-speech/missing-credentials", "Configure speech credentials and enable the selected Doubao ASR and TTS resources.", { operation });
			return {
				[operation === "asr" ? "X-Api-App-Key" : "X-Api-App-Id"]: app.value,
				"X-Api-Access-Key": token.value
			};
		}
		failure(error, operation, signal, caller, provider) {
			if (caller.aborted) return caller.reason instanceof Error ? caller.reason : /* @__PURE__ */ new Error("Speech request cancelled");
			if (this.lifetime.signal.aborted) return /* @__PURE__ */ new Error("Doubao voice service unloaded");
			let failed;
			if (signal.aborted) failed = new RemoteError("voice-speech/provider-failed", "Speech service timed out. Try a shorter utterance or sentence.", {
				operation,
				reason: "timeout"
			});
			else if (error instanceof RemoteError) failed = error;
			else {
				const reason = error instanceof SpeechProviderFailure ? error.reason : "network";
				failed = new RemoteError("voice-speech/provider-failed", "Speech service failed. Check the configured credentials, resource access, and network before retrying.", {
					operation,
					reason
				});
			}
			if (provider !== void 0 && failed instanceof RemoteError) return new RemoteError(failed.code, failed.message, {
				...failed.details,
				provider
			});
			return failed;
		}
		validateUrl(value, secure, local) {
			const url = new URL(value);
			if (url.username || url.password || url.hash || url.protocol !== secure && !(url.protocol === local && [
				"localhost",
				"127.0.0.1",
				"[::1]"
			].includes(url.hostname))) throw new Error(`Doubao voice URL must use ${secure} or a loopback ${local} address without URL credentials`);
		}
	};
})();
export { VoiceSpeechDoubao as default };
