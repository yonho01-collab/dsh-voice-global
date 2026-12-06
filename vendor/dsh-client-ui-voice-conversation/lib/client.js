window.__ModuleLoader__.load({
	id: "@deepseek-ai/dsh-client-ui-voice-conversation",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let zod = require("zod");
		let _deepseek_ai_dsh_client_store = require("@deepseek-ai/dsh-client-store");
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_jsx_runtime = require("react/jsx-runtime");
		// ../../../node_modules/.pnpm/@deepseek-ai+dsh-typert-protocol@0.2.2-rc.1_@deepseek-ai+cordis@4.1.0/node_modules/@deepseek-ai/dsh-typert-protocol/lib/types/remote-info.js
		/** Lazy assembly of generated Remote definitions using caller-supplied Zod; no runtime imports. */
		/**
		* Retain one generated definition per endpoint without constructing parsers or projections.
		* The class instance builds its shared descriptor/method index on first access;
		* input schemas and JSON Schema projections are cached only when requested.
		* @param spec - compiler-produced method facts and Zod factories.
		* @param zod - the generated artifact's Zod runtime for named-input parsers.
		* @returns a lazy, mountable info instance with no registration or transport effects.
		*/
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
				if (this.index !== void 0) return this.index;
				const zod = this.zod;
				const descriptors = [];
				const methods = Object.create(null);
				for (const [endpoint, definition] of Object.entries(this.spec.methods)) {
					const separator = endpoint.indexOf("/");
					const namespace = endpoint.slice(0, separator);
					const method = endpoint.slice(separator + 1);
					const parameters = definition.parameters.map((parameter) => ({
						...parameter,
						wire: parameter.wire ?? parameter.name
					}));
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
						methods[endpoint] = Object.assign(descriptor, {
							input(options) {
								const strict = options?.strict === true;
								return inputs[strict ? 1 : 0] ??= new NamedInput(parameters, strict, zod);
							},
							invoke(remote, input, signal) {
								const named = input;
								const values = parameters.map((parameter) => named[parameter.wire]);
								if (definition.cancellation !== void 0) values.push(signal);
								const receiver = Reflect.get(remote, namespace);
								return Reflect.get(receiver, method).apply(receiver, values);
							}
						});
					}
					descriptors.push(descriptor);
				}
				return this.index = {
					descriptors,
					methods
				};
			}
		};
		function optional(parameter) {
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
				return [parameter.wire, optional(parameter) ? value.optional() : value.nonoptional()];
			})));
			get jsonSchema() {
				return this.project().jsonSchema;
			}
			get jsonSchemaError() {
				return this.project().jsonSchemaError;
			}
			project() {
				if (this.projection !== void 0) return this.projection;
				const unavailable = this.parameters.find((parameter) => this.codec(parameter).jsonSchema === void 0);
				if (unavailable !== void 0) return this.projection = { jsonSchemaError: this.codec(unavailable).jsonSchemaError ?? `No JSON Schema for parameter ${unavailable.wire}` };
				return this.projection = { jsonSchema: {
					type: "object",
					properties: Object.fromEntries(this.parameters.map((parameter) => [parameter.wire, {
						...this.codec(parameter).jsonSchema,
						...parameter.description === void 0 ? {} : { description: parameter.description }
					}])),
					required: this.parameters.filter((parameter) => !optional(parameter)).map((parameter) => parameter.wire),
					additionalProperties: false
				} };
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
					this.projection = { value: schema === void 0 ? void 0 : {
						...schema,
						description: this.spec.description
					} };
				}
				return this.projection.value;
			}
		};
		// ../voice-speech-doubao/lib/typert.remote-client.js
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_catalog_result$schema$value ??= zod.z.object({
			"credentialRefs": zod.z.object({
				"apiKey": zod.z.string(),
				"appId": zod.z.string(),
				"accessToken": zod.z.string()
			}).optional().describe("Reference names only; secret values never leave the Host."),
			"asrProvider": zod.z.union([zod.z.literal("deepseek"), zod.z.literal("doubao")]).optional(),
			"ttsProvider": zod.z.union([zod.z.literal("deepseek"), zod.z.literal("doubao")]).optional(),
			"deepseekSpeaker": zod.z.union([zod.z.literal("stella"), zod.z.literal("tide")]).optional(),
			"voice": zod.z.object({
				"speaker": zod.z.string().describe("Doubao speaker identifier."),
				"speechRate": zod.z.number().describe("Integer provider rate from -50 through 100; zero keeps the original rate."),
				"pitch": zod.z.number().describe("Integer provider pitch adjustment from -12 through 12."),
				"style": zod.z.union([
					zod.z.literal("natural"),
					zod.z.literal("gentle"),
					zod.z.literal("lively")
				]).describe("Instruction preset; natural sends no style instruction.")
			}).describe("Current saved selection; a request preview never changes it."),
			"voices": zod.z.array(zod.z.object({
				"speaker": zod.z.string().describe("Doubao speaker identifier."),
				"name": zod.z.string().describe("Official speaker name; a custom speaker uses its configured identifier."),
				"styles": zod.z.array(zod.z.union([
					zod.z.literal("natural"),
					zod.z.literal("gentle"),
					zod.z.literal("lively")
				])).describe("Styles verified for this speaker; unknown custom speakers allow natural only.")
			})).describe("Compatible speaker presets, including the configured custom speaker when needed."),
			"settingsNamespace": zod.z.string().optional().describe("Loader entry id used by ConfigForm; absent outside a profile composition."),
			"sampleRate": zod.z.number().describe("Mono PCM16 synthesis sample rate in Hz."),
			"silenceMs": zod.z.number().describe("Silence duration ending one recorded utterance."),
			"maxUtteranceMs": zod.z.number().describe("Maximum duration of one utterance."),
			"threshold": zod.z.number().describe("Minimum microphone RMS treated as speech."),
			"minSpeechMs": zod.z.number().describe("Minimum sustained microphone speech before interrupting playback."),
			"maxTextLength": zod.z.number().describe("Maximum Unicode code points accepted by one synthesis request.")
		});
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema$value ??= zod.z.object({
			"deepseekSpeaker": zod.z.union([zod.z.literal("stella"), zod.z.literal("tide")]).optional(),
			"text": zod.z.string().describe("Plain text to speak."),
			"voice": zod.z.object({
				"speaker": zod.z.string().describe("Doubao speaker identifier."),
				"speechRate": zod.z.number().describe("Integer provider rate from -50 through 100; zero keeps the original rate."),
				"pitch": zod.z.number().describe("Integer provider pitch adjustment from -12 through 12."),
				"style": zod.z.union([
					zod.z.literal("natural"),
					zod.z.literal("gentle"),
					zod.z.literal("lively")
				]).describe("Instruction preset; natural sends no style instruction.")
			}).optional().describe("Complete preview selection; omission captures the current saved Host defaults.")
		});
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema$value ??= zod.z.object({
			"sampleRate": zod.z.number().optional().describe("Actual rate for this request, including after provider changes."),
			"audio": zod.z.string().describe("Canonical base64 audio, using the catalog's sample rate.")
		});
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema$value ??= zod.z.object({ "wavBase64": zod.z.string().describe("Complete WAV bytes; audio remains transient.") });
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema$value ??= zod.z.object({ "text": zod.z.string().describe("Recognized text; an empty string means no speech was recognized.") });
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema$value ??= zod.z.strictObject({
			"deepseekSpeaker": zod.z.union([zod.z.literal("stella"), zod.z.literal("tide")]).optional(),
			"text": zod.z.string().describe("Plain text to speak."),
			"voice": zod.z.strictObject({
				"speaker": zod.z.string().describe("Doubao speaker identifier."),
				"speechRate": zod.z.number().describe("Integer provider rate from -50 through 100; zero keeps the original rate."),
				"pitch": zod.z.number().describe("Integer provider pitch adjustment from -12 through 12."),
				"style": zod.z.union([
					zod.z.literal("natural"),
					zod.z.literal("gentle"),
					zod.z.literal("lively")
				]).describe("Instruction preset; natural sends no style instruction.")
			}).optional().describe("Complete preview selection; omission captures the current saved Host defaults.")
		});
		let _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema$value;
		const _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema = () => _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema$value ??= zod.z.strictObject({ "wavBase64": zod.z.string().describe("Complete WAV bytes; audio remains transient.") });
		const TYPERT_REMOTE$1 = createTypertRemoteInfo({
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
						jsonSchema: {
							"type": "object",
							"properties": {
								"credentialRefs": {
									"type": "object",
									"properties": {
										"apiKey": { "type": "string" },
										"appId": { "type": "string" },
										"accessToken": { "type": "string" }
									},
									"required": [
										"apiKey",
										"appId",
										"accessToken"
									],
									"additionalProperties": true,
									"description": "Reference names only; secret values never leave the Host."
								},
								"asrProvider": {
									"type": "string",
									"enum": ["deepseek", "doubao"]
								},
								"ttsProvider": {
									"type": "string",
									"enum": ["deepseek", "doubao"]
								},
								"deepseekSpeaker": {
									"type": "string",
									"enum": ["stella", "tide"]
								},
								"voice": {
									"type": "object",
									"properties": {
										"speaker": {
											"type": "string",
											"description": "Doubao speaker identifier."
										},
										"speechRate": {
											"type": "number",
											"description": "Integer provider rate from -50 through 100; zero keeps the original rate."
										},
										"pitch": {
											"type": "number",
											"description": "Integer provider pitch adjustment from -12 through 12."
										},
										"style": {
											"type": "string",
											"enum": [
												"natural",
												"gentle",
												"lively"
											],
											"description": "Instruction preset; natural sends no style instruction."
										}
									},
									"required": [
										"speaker",
										"speechRate",
										"pitch",
										"style"
									],
									"additionalProperties": true,
									"description": "Current saved selection; a request preview never changes it."
								},
								"voices": {
									"type": "array",
									"items": {
										"type": "object",
										"properties": {
											"speaker": {
												"type": "string",
												"description": "Doubao speaker identifier."
											},
											"name": {
												"type": "string",
												"description": "Official speaker name; a custom speaker uses its configured identifier."
											},
											"styles": {
												"type": "array",
												"items": {
													"type": "string",
													"enum": [
														"natural",
														"gentle",
														"lively"
													]
												},
												"description": "Styles verified for this speaker; unknown custom speakers allow natural only."
											}
										},
										"required": [
											"speaker",
											"name",
											"styles"
										],
										"additionalProperties": true
									},
									"description": "Compatible speaker presets, including the configured custom speaker when needed."
								},
								"settingsNamespace": {
									"type": "string",
									"description": "Loader entry id used by ConfigForm; absent outside a profile composition."
								},
								"sampleRate": {
									"type": "number",
									"description": "Mono PCM16 synthesis sample rate in Hz."
								},
								"silenceMs": {
									"type": "number",
									"description": "Silence duration ending one recorded utterance."
								},
								"maxUtteranceMs": {
									"type": "number",
									"description": "Maximum duration of one utterance."
								},
								"threshold": {
									"type": "number",
									"description": "Minimum microphone RMS treated as speech."
								},
								"minSpeechMs": {
									"type": "number",
									"description": "Minimum sustained microphone speech before interrupting playback."
								},
								"maxTextLength": {
									"type": "number",
									"description": "Maximum Unicode code points accepted by one synthesis request."
								}
							},
							"required": [
								"voice",
								"voices",
								"sampleRate",
								"silenceMs",
								"maxUtteranceMs",
								"threshold",
								"minSpeechMs",
								"maxTextLength"
							],
							"additionalProperties": true
						}
					},
					sourceLocation: {
						"file": "packages/experimental/voice-speech-doubao/src/index.ts",
						"line": 151,
						"column": 3
					}
				},
				"voiceSpeech/synthesize": {
					service: "voiceSpeech",
					description: "Stream consecutive PCM16 little-endian mono audio chunks for one sentence.",
					mode: "stream",
					invocation: { kind: "direct" },
					parameters: [{
						name: "request",
						description: "plain text with optional one-request preview preferences.",
						source: "json",
						codec: {
							mode: "strict",
							typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceSynthesisRequest",
							create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0$schema,
							jsonSchema: {
								"type": "object",
								"properties": {
									"deepseekSpeaker": {
										"type": "string",
										"enum": ["stella", "tide"]
									},
									"text": {
										"type": "string",
										"description": "Plain text to speak."
									},
									"voice": {
										"type": "object",
										"properties": {
											"speaker": {
												"type": "string",
												"description": "Doubao speaker identifier."
											},
											"speechRate": {
												"type": "number",
												"description": "Integer provider rate from -50 through 100; zero keeps the original rate."
											},
											"pitch": {
												"type": "number",
												"description": "Integer provider pitch adjustment from -12 through 12."
											},
											"style": {
												"type": "string",
												"enum": [
													"natural",
													"gentle",
													"lively"
												],
												"description": "Instruction preset; natural sends no style instruction."
											}
										},
										"required": [
											"speaker",
											"speechRate",
											"pitch",
											"style"
										],
										"additionalProperties": true,
										"description": "Complete preview selection; omission captures the current saved Host defaults."
									}
								},
								"required": ["text"],
								"additionalProperties": true
							}
						},
						strictCodec: {
							mode: "strict",
							typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceSynthesisRequest",
							create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_parameter_0_strict$schema,
							jsonSchema: {
								"type": "object",
								"properties": {
									"deepseekSpeaker": {
										"type": "string",
										"enum": ["stella", "tide"]
									},
									"text": {
										"type": "string",
										"description": "Plain text to speak."
									},
									"voice": {
										"type": "object",
										"properties": {
											"speaker": {
												"type": "string",
												"description": "Doubao speaker identifier."
											},
											"speechRate": {
												"type": "number",
												"description": "Integer provider rate from -50 through 100; zero keeps the original rate."
											},
											"pitch": {
												"type": "number",
												"description": "Integer provider pitch adjustment from -12 through 12."
											},
											"style": {
												"type": "string",
												"enum": [
													"natural",
													"gentle",
													"lively"
												],
												"description": "Instruction preset; natural sends no style instruction."
											}
										},
										"required": [
											"speaker",
											"speechRate",
											"pitch",
											"style"
										],
										"additionalProperties": false,
										"description": "Complete preview selection; omission captures the current saved Host defaults."
									}
								},
								"required": ["text"],
								"additionalProperties": false
							}
						}
					}],
					cancellation: { parameter: "signal" },
					result: {
						mode: "strict",
						typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceAudioChunk",
						create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_synthesize_result$schema,
						description: "base64 audio chunks; a failure after output leaves partial audio.",
						jsonSchema: {
							"type": "object",
							"properties": {
								"sampleRate": {
									"type": "number",
									"description": "Actual rate for this request, including after provider changes."
								},
								"audio": {
									"type": "string",
									"description": "Canonical base64 audio, using the catalog's sample rate."
								}
							},
							"required": ["audio"],
							"additionalProperties": true
						}
					},
					sourceLocation: {
						"file": "packages/experimental/voice-speech-doubao/src/index.ts",
						"line": 196,
						"column": 10
					}
				},
				"voiceSpeech/transcribe": {
					service: "voiceSpeech",
					description: "Transcribe one complete WAV recording without submitting to an Agent.",
					invocation: { kind: "direct" },
					parameters: [{
						name: "request",
						description: "canonical base64 16 kHz mono PCM16 WAV.",
						source: "json",
						codec: {
							mode: "strict",
							typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceTranscriptionRequest",
							create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0$schema,
							jsonSchema: {
								"type": "object",
								"properties": { "wavBase64": {
									"type": "string",
									"description": "Complete WAV bytes; audio remains transient."
								} },
								"required": ["wavBase64"],
								"additionalProperties": true
							}
						},
						strictCodec: {
							mode: "strict",
							typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceTranscriptionRequest",
							create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_parameter_0_strict$schema,
							jsonSchema: {
								"type": "object",
								"properties": { "wavBase64": {
									"type": "string",
									"description": "Complete WAV bytes; audio remains transient."
								} },
								"required": ["wavBase64"],
								"additionalProperties": false
							}
						}
					}],
					cancellation: { parameter: "signal" },
					result: {
						mode: "strict",
						typeSymbol: "@deepseek-ai/dsh-voice-speech-doubao/types#VoiceTranscript",
						create: _deepseek_ai_dsh_voice_speech_doubao_voiceSpeech_transcribe_result$schema,
						description: "final recognized text, empty when no speech was recognized.",
						jsonSchema: {
							"type": "object",
							"properties": { "text": {
								"type": "string",
								"description": "Recognized text; an empty string means no speech was recognized."
							} },
							"required": ["text"],
							"additionalProperties": true
						}
					},
					sourceLocation: {
						"file": "packages/experimental/voice-speech-doubao/src/index.ts",
						"line": 169,
						"column": 9
					}
				}
			}
		}, zod.z);
		// src/client/levels.ts
		const listeners = /* @__PURE__ */ new Map();
		/** Subscribe a mounted call visual to its own microphone. */
		function subscribeVoiceLevel(id, listener) {
			const set = listeners.get(id) ?? /* @__PURE__ */ new Set();
			listeners.set(id, set);
			set.add(listener);
			return () => {
				set.delete(listener);
				if (!set.size) listeners.delete(id);
			};
		}
		/** Publish a bounded RMS level to this Session's visible call. */
		function publishVoiceLevel(id, level) {
			for (const listener of listeners.get(id) ?? []) listener(level);
		}
		// src/client/utterance.ts
		/** ASR accepts mono PCM16 at this protocol-defined rate. */
		const CAPTURE_RATE = 16e3;
		/** Retain one second before speech onset and emit duration-bounded utterances. */
		var UtteranceDetector = class {
			config;
			onStart;
			onUtterance;
			chunks = [];
			samples = 0;
			onsetSamples = 0;
			silence = 0;
			active = false;
			detection;
			constructor(config, onStart, onUtterance) {
				this.config = config;
				this.onStart = onStart;
				this.onUtterance = onUtterance;
				this.detection = config;
			}
			/**
			* Change onset detection while preserving an utterance already being recorded.
			* @param detection - saved threshold and minimum continuous speech duration.
			*/
			configure(detection) {
				this.detection = detection;
			}
			/** Discard partial microphone input when capture is suspended. */
			reset() {
				this.chunks = [];
				this.samples = 0;
				this.onsetSamples = 0;
				this.silence = 0;
				this.active = false;
			}
			retainRecent(limit) {
				while (this.samples > limit) {
					const first = this.chunks[0];
					const remove = Math.min(first.length, this.samples - limit);
					if (remove === first.length) this.chunks.shift();
					else this.chunks[0] = first.slice(remove);
					this.samples -= remove;
				}
			}
			/**
			* Consume one microphone frame and emit a bounded utterance when its recording ends.
			* @param frame - consecutive mono 16 kHz microphone samples.
			*/
			push(frame) {
				if (frame.length === 0) return;
				let power = 0;
				for (const sample of frame) power += sample * sample;
				const speech = Math.sqrt(power / frame.length) >= this.detection.threshold;
				this.chunks.push(frame.slice());
				this.samples += frame.length;
				if (!this.active) {
					this.onsetSamples = speech ? this.onsetSamples + frame.length : 0;
					const availableMs = Math.max(0, this.config.maxUtteranceMs - this.detection.minSpeechMs - this.config.silenceMs);
					const preRollSamples = Math.min(CAPTURE_RATE, Math.floor(availableMs * CAPTURE_RATE / 1e3));
					this.retainRecent(preRollSamples + this.onsetSamples);
					if (!speech || this.onsetSamples * 1e3 < this.detection.minSpeechMs * 16e3) return;
					this.active = true;
					this.onStart();
				}
				this.silence = speech ? 0 : this.silence + frame.length;
				if (this.silence * 1e3 < this.config.silenceMs * 16e3 && this.samples * 1e3 < this.config.maxUtteranceMs * 16e3) return;
				const limit = Math.min(this.samples, Math.floor(this.config.maxUtteranceMs * CAPTURE_RATE / 1e3));
				const joined = new Float32Array(limit);
				let offset = 0;
				for (const chunk of this.chunks) {
					const part = chunk.subarray(0, limit - offset);
					joined.set(part, offset);
					offset += part.length;
				}
				this.reset();
				this.onUtterance(joined);
			}
		};
		/**
		* Encode one utterance as canonical mono PCM16 WAV.
		* @param samples - 16 kHz samples.
		* @returns WAV bytes.
		*/
		function encodeUtterance(samples) {
			const bytes = new Uint8Array(44 + samples.length * 2), view = new DataView(bytes.buffer);
			const write = (offset, text) => {
				for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
			};
			write(0, "RIFF");
			view.setUint32(4, bytes.length - 8, true);
			write(8, "WAVE");
			write(12, "fmt ");
			view.setUint32(16, 16, true);
			view.setUint16(20, 1, true);
			view.setUint16(22, 1, true);
			view.setUint32(24, CAPTURE_RATE, true);
			view.setUint32(28, CAPTURE_RATE * 2, true);
			view.setUint16(32, 2, true);
			view.setUint16(34, 16, true);
			write(36, "data");
			view.setUint32(40, samples.length * 2, true);
			for (const [index, sample] of samples.entries()) {
				const value = Math.max(-1, Math.min(1, sample));
				view.setInt16(44 + index * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
			}
			return bytes;
		}
		/**
		* Encode binary request fields.
		* @param bytes - recording bytes.
		* @returns canonical base64.
		*/
		function base64(bytes) {
			let text = "";
			for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
			return btoa(text);
		}
		/** Split bounded sentences by Unicode code points, omitting text without letters or numbers. */
		var SpeechSentences = class {
			limit;
			pending = "";
			constructor(limit) {
				this.limit = limit;
			}
			/**
			* Append text and release each complete sentence within the provider limit.
			* @param text - new assistant text delta.
			* @returns complete bounded sentences containing readable text.
			*/
			push(text) {
				this.pending = (this.pending + text).trimStart();
				const sentences = [];
				for (;;) {
					const points = Array.from(this.pending);
					const end = points.findIndex((point) => /[。！？!?；;\n]/u.test(point));
					const period = this.pending.search(/\.(?:\s|$)/u);
					const periodEnd = period < 0 ? -1 : Array.from(this.pending.slice(0, period + 1)).length - 1;
					const boundary = end < 0 ? periodEnd : periodEnd < 0 ? end : Math.min(end, periodEnd);
					const size = boundary >= 0 ? Math.min(boundary + 1, this.limit) : points.length >= this.limit ? this.limit : 0;
					if (size === 0) break;
					const sentence = points.slice(0, size).join("").trim();
					this.pending = points.slice(size).join("").trimStart();
					if (/[\p{L}\p{N}]/u.test(sentence)) sentences.push(sentence);
				}
				return sentences;
			}
			/**
			* Release the last incomplete sentence after a successful assistant settlement.
			* @returns the remaining text when it contains letters or numbers.
			*/
			finish() {
				const text = this.pending.trim();
				this.pending = "";
				return /[\p{L}\p{N}]/u.test(text) ? [text] : [];
			}
		};
		// src/client/audio.ts
		/** AudioWorklet microphone ownership and ordered PCM playback for one call. */
		/** Localized failure identity; provider details never enter this browser error. */
		var VoiceAudioError = class extends Error {
			kind;
			constructor(kind) {
				super(kind);
				this.kind = kind;
			}
		};
		const WORKLET = `class VoiceCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) { const frame = channel.slice(); this.port.postMessage(frame, [frame.buffer]); }
    return true;
  }
}
registerProcessor('dsh-voice-capture', VoiceCapture);`;
		/** Browser resources for one call; late microphone grants release their tracks. */
		var BrowserCallAudio = class {
			volume;
			meter;
			context;
			stream;
			source;
			worklet;
			nodes = /* @__PURE__ */ new Map();
			nextTime = 0;
			closed = false;
			disposal;
			constructor(volume = () => 1, meter = () => {}) {
				this.volume = volume;
				this.meter = meter;
			}
			async activate() {
				if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined" || !navigator.mediaDevices) throw new VoiceAudioError("unavailable");
				this.context = new AudioContext({ sampleRate: CAPTURE_RATE });
				try {
					await this.context.resume();
				} catch (_error) {
					throw new VoiceAudioError("playback");
				}
				if (this.closed) return;
				if (this.context.sampleRate !== 16e3) throw new VoiceAudioError("unavailable");
			}
			async capture(frame, failure, signal) {
				const context = this.context;
				if (!context || !context.audioWorklet) throw new VoiceAudioError("unavailable");
				const acquisition = navigator.mediaDevices.getUserMedia({
					audio: {
						channelCount: 1,
						echoCancellation: true,
						noiseSuppression: true,
						autoGainControl: true
					},
					video: false
				});
				const cancelled = Promise.withResolvers();
				const abort = () => {
					cancelled.reject(signal.reason);
				};
				let released = false;
				const release = (stream) => {
					if (released) return;
					released = true;
					for (const track of stream.getTracks()) track.stop();
				};
				signal.addEventListener("abort", abort, { once: true });
				acquisition.then((stream) => {
					if (signal.aborted || this.closed) release(stream);
				}, () => {});
				try {
					signal.throwIfAborted();
					const stream = await Promise.race([acquisition, cancelled.promise]);
					if (signal.aborted || this.closed) {
						release(stream);
						throw signal.reason ?? new DOMException("Voice call ended", "AbortError");
					}
					this.stream = stream;
				} catch (error) {
					if (signal.aborted) throw signal.reason;
					throw new VoiceAudioError(error instanceof DOMException && error.name === "NotAllowedError" ? "permission" : "microphone");
				} finally {
					signal.removeEventListener("abort", abort);
				}
				signal.throwIfAborted();
				const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
				try {
					await context.audioWorklet.addModule(url);
				} finally {
					URL.revokeObjectURL(url);
				}
				signal.throwIfAborted();
				this.source = context.createMediaStreamSource(this.stream);
				this.worklet = new AudioWorkletNode(context, "dsh-voice-capture", {
					numberOfInputs: 1,
					numberOfOutputs: 0
				});
				this.worklet.port.onmessage = (event) => {
					if (this.closed || signal.aborted) return;
					if (!(event.data instanceof Float32Array)) {
						failure();
						return;
					}
					let energy = 0;
					for (const sample of event.data) energy += sample * sample;
					this.meter(Math.min(1, Math.sqrt(energy / event.data.length) * 8));
					frame(event.data);
				};
				this.worklet.onprocessorerror = failure;
				for (const track of this.stream.getTracks()) track.addEventListener("ended", failure, { signal });
				this.source.connect(this.worklet);
			}
			append(encoded, sampleRate) {
				const context = this.context;
				if (!context || this.closed) return;
				const binary = atob(encoded);
				if (binary.length % 2 !== 0) throw new VoiceAudioError("playback");
				if (binary.length === 0) return;
				const buffer = context.createBuffer(1, binary.length / 2, sampleRate), samples = buffer.getChannelData(0);
				for (let i = 0; i < samples.length; i++) {
					const value = binary.charCodeAt(i * 2) | binary.charCodeAt(i * 2 + 1) << 8;
					samples[i] = (value >= 32768 ? value - 65536 : value) / 32768;
				}
				const source = context.createBufferSource(), gain = context.createGain(), done = Promise.withResolvers();
				const finish = () => {
					source.disconnect();
					gain.disconnect();
					this.nodes.delete(source);
					done.resolve();
				};
				this.nodes.set(source, {
					done: done.promise,
					finish
				});
				gain.gain.value = this.volume();
				gain.connect(context.destination);
				source.buffer = buffer;
				source.connect(gain);
				source.onended = finish;
				const at = Math.max(context.currentTime, this.nextTime);
				this.nextTime = at + buffer.duration;
				source.start(at);
			}
			async drain() {
				await Promise.all([...this.nodes.values()].map((node) => node.done));
			}
			stopPlayback() {
				for (const [source, node] of [...this.nodes]) {
					source.stop();
					node.finish();
				}
				this.nextTime = 0;
			}
			async pause() {
				this.meter(0);
				if (!this.closed && this.context) await this.context.suspend();
			}
			async resume() {
				if (!this.closed && this.context) await this.context.resume();
			}
			dispose() {
				if (this.disposal) return this.disposal;
				this.closed = true;
				this.meter(0);
				this.stopPlayback();
				this.source?.disconnect();
				if (this.worklet) {
					this.worklet.port.onmessage = null;
					this.worklet.onprocessorerror = null;
					this.worklet.port.close();
					this.worklet.disconnect();
				}
				this.stream?.getTracks().forEach((track) => {
					track.stop();
				});
				const context = this.context;
				this.disposal = context && context.state !== "closed" ? context.close() : Promise.resolve();
				return this.disposal;
			}
		};
		// src/client/output.ts
		/** Admit text from this call's submissions and delivered Host reminders. */
		var VoiceOutput = class {
			limit;
			speak;
			stop;
			requests = /* @__PURE__ */ new Set();
			turn = 0;
			ownedTurn;
			step = 0;
			text = "";
			sentences;
			settled = /* @__PURE__ */ new Set();
			constructor(limit, speak, stop) {
				this.limit = limit;
				this.speak = speak;
				this.stop = stop;
				this.sentences = new SpeechSentences(limit);
			}
			/**
			* Admit a future response only after the identified prompt reaches the Session log.
			* @param id - ordinary prompt receipt id created by this call.
			*/
			expect(id) {
				this.requests.add(id);
			}
			/** Invalidate response ownership after interruption or history replacement. */
			reset() {
				this.requests.clear();
				this.ownedTurn = void 0;
				this.step = 0;
				this.text = "";
				this.sentences = new SpeechSentences(this.limit);
				this.stop();
			}
			/**
			* Consume live response events without reading reasoning or tool results.
			* @param entries - newly appended or settled events, never a history baseline.
			*/
			accept(entries) {
				for (const { event } of entries) {
					if (event.type === "turn/start") {
						this.turn = event.data.turn;
						continue;
					}
					if (event.type === "user/message") {
						const source = event.data.source;
						if ([
							"runtime-context",
							"skill-catalog",
							"time-context",
							"agent-instructions"
						].includes(String(source.kind))) continue;
						if (String(source.kind) === "schedule") {
							const text = event.data.content.filter((block) => block.type === "text").map((block) => block.text).join("");
							this.ownedTurn = text.startsWith("[SCHEDULE REMINDER]") || text.startsWith("[SCHEDULE REMINDER BATCH]") ? this.turn : void 0;
						} else if (source.kind === "user") {
							if ("rpcId" in source && typeof source.rpcId === "string" && this.requests.has(source.rpcId)) {
								this.requests.delete(source.rpcId);
								this.ownedTurn = this.turn;
							} else this.ownedTurn = void 0;
						} else this.ownedTurn = void 0;
						continue;
					}
					if (event.type === "assistant/live-chunk" && event.data.turn === this.ownedTurn) {
						this.selectStep(event.data.step);
						const chunk = event.data.chunk;
						if (chunk.type === "text-delta") this.append(chunk.text);
						if (chunk.type === "finish" && (chunk.reason.kind === "aborted" || chunk.reason.kind === "error")) this.reset();
						continue;
					}
					if (event.type === "assistant/attempt" && event.data.turn === this.ownedTurn) {
						this.selectStep(event.data.step);
						this.text = "";
						this.sentences = new SpeechSentences(this.limit);
						this.stop();
						continue;
					}
					if (event.type !== "assistant/message" || event.data.turn !== this.ownedTurn) continue;
					const key = `${event.data.turn}:${event.data.step}`;
					if (this.settled.has(key)) continue;
					this.settled.add(key);
					this.selectStep(event.data.step);
					if (event.data.interrupted) {
						this.reset();
						continue;
					}
					const text = event.data.message.content.filter((block) => block.type === "text").map((block) => block.text).join("");
					if (text.startsWith(this.text)) this.append(text.slice(this.text.length));
					for (const sentence of this.sentences.finish()) this.speak(sentence);
				}
			}
			selectStep(step) {
				if (this.step === step) return;
				this.step = step;
				this.text = "";
				this.sentences = new SpeechSentences(this.limit);
			}
			append(text) {
				this.text += text;
				for (const sentence of this.sentences.push(text)) this.speak(sentence);
			}
		};
		// src/client/call.ts
		/** One call; closing it leaves already submitted Agent work under ordinary Session control. */
		var VoiceCall = class {
			binding;
			remote;
			personal;
			audio;
			publish;
			release;
			ready;
			detection;
			lifetime = new AbortController();
			speech = new AbortController();
			tasks = /* @__PURE__ */ new Set();
			output;
			speechTail = Promise.resolve();
			recognitionTail = Promise.resolve();
			cancellation = Promise.resolve();
			admission = Promise.resolve();
			recognition;
			generation = 0;
			eventSeq = -1;
			lastTurnStartSeq = -1;
			lastTurnEndSeq = -1;
			pendingInput;
			recording = false;
			transcriptParts = [];
			queuedUtterances = 0;
			speaking = 0;
			disposeEvents = () => {};
			disposeStatus = () => {};
			disposal;
			pauseLeases = /* @__PURE__ */ new Set();
			backgroundPause;
			audioTransitions = Promise.resolve();
			audioReady = false;
			audioPaused = false;
			warning;
			vad;
			get paused() {
				return this.pauseLeases.size > 0;
			}
			constructor(binding, remote, personal, audio, publish, release, ready = Promise.resolve(binding), detection = (initial) => initial) {
				this.binding = binding;
				this.remote = remote;
				this.personal = personal;
				this.audio = audio;
				this.publish = publish;
				this.release = release;
				this.ready = ready;
				this.detection = detection;
			}
			/**
			* Start capture with playback unlocked by the user's click.
			* @returns after startup settles.
			*/
			start() {
				this.publish({ phase: "connecting" });
				return this.track(this.begin());
			}
			async begin() {
				try {
					await this.audio.activate();
					this.audioReady = true;
					await this.synchronizeAudio();
					await this.withLifetime(this.ready);
					const result = await this.withLifetime(this.remote.catalog(this.lifetime.signal));
					if (!result.ok) {
						this.fail("connection");
						return;
					}
					await this.connectPresence();
					this.lifetime.signal.throwIfAborted();
					const catalog = result.value;
					this.output = new VoiceOutput(catalog.maxTextLength, (sentence) => {
						this.speak(sentence, catalog.sampleRate);
					}, () => {
						this.stopSpeech();
					});
					const initial = this.binding.eventSource.getSnapshot();
					this.eventSeq = initial.entries.reduce((maximum, entry) => Math.max(maximum, entry.event.seq), -1);
					let revision = initial.revision;
					this.disposeEvents = this.binding.eventSource.subscribe(() => {
						const snapshot = this.binding.eventSource.getSnapshot();
						if (snapshot.revision === revision || this.lifetime.signal.aborted) return;
						revision = snapshot.revision;
						const change = snapshot.change;
						if (change.kind === "append") {
							for (const { event } of change.entries) {
								this.eventSeq = Math.max(this.eventSeq, event.seq);
								this.observeInput(event);
								if (event.type === "turn/start") this.lastTurnStartSeq = event.seq;
								if (event.type === "turn/end") {
									this.lastTurnEndSeq = event.seq;
									if (this.pendingInput?.outcome === "claimed" && event.seq > this.pendingInput.afterSeq) this.pendingInput = void 0;
								}
							}
							this.output?.accept(change.entries);
						} else if (change.kind === "settle-assistant" && change.entry) this.output?.accept([change.entry]);
						else if (change.kind === "replace") this.fail("connection");
					});
					this.disposeStatus = this.binding.session.subscribe(() => {
						if (this.binding.session.getSnapshot().openState === "error") this.fail("connection");
						else if (!this.binding.session.getSnapshot().running && this.speaking === 0 && this.queuedUtterances === 0) this.publishLive("listening");
					});
					let utteranceGeneration = 0;
					const vad = new UtteranceDetector(catalog, () => {
						utteranceGeneration = this.interrupt();
					}, (samples) => {
						this.recording = false;
						this.recognize(samples, utteranceGeneration);
					});
					this.vad = vad;
					await this.audio.capture((samples) => {
						if (this.paused) return;
						vad.configure(this.detection(catalog));
						vad.push(samples);
					}, () => {
						this.fail("microphone");
					}, this.lifetime.signal);
					this.publishLive("listening");
				} catch (error) {
					if (!this.lifetime.signal.aborted) this.fail(error instanceof VoiceAudioError ? error.kind : "connection");
				}
			}
			connectPresence() {
				const ready = Promise.withResolvers();
				const stream = this.personal.call(this.binding.sessionId, this.lifetime.signal);
				this.track((async () => {
					try {
						for await (const _state of stream) ready.resolve();
						if (!this.stopped()) throw new Error("Voice context connection closed");
					} catch (error) {
						ready.reject(error);
						if (!this.stopped()) this.fail("connection");
					} finally {
						stream.dispose();
						ready.reject(new DOMException("Voice call ended", "AbortError"));
					}
				})());
				return this.withLifetime(ready.promise);
			}
			interrupt() {
				const generation = this.generation;
				this.recording = true;
				if (this.lifetime.signal.aborted) return generation;
				if (this.warning !== void 0) {
					this.warning = void 0;
					this.publishLive("listening");
				}
				const pending = this.pendingInput;
				this.output?.reset();
				const admission = this.admission, previous = this.cancellation;
				this.cancellation = this.track((async () => {
					await previous;
					await admission;
					if (this.lifetime.signal.aborted) return;
					if (pending === void 0 && !this.binding.session.getSnapshot().running) return;
					let afterSeq = this.lastTurnStartSeq > this.lastTurnEndSeq ? this.lastTurnStartSeq : void 0;
					if (pending !== void 0) {
						if (pending.outcome === "unseen") {
							this.fail("cancellation");
							return;
						}
						if (pending.outcome === "queued" && pending.occurrence !== void 0) {
							const removed = await this.withLifetime(this.binding.session.updateQueue(pending.occurrence.id, { kind: "remove" }));
							if (removed.ok) {
								pending.outcome = "canceled";
								if (this.pendingInput === pending) this.pendingInput = void 0;
							} else if (removed.error.code !== "session/queue-item-not-found" || !this.wasClaimed(pending)) {
								this.fail("cancellation");
								return;
							}
						}
						if (pending.outcome === "claimed") afterSeq = pending.afterSeq;
					}
					if (!(await this.withLifetime(this.binding.session.cancel())).ok) {
						this.fail("cancellation");
						return;
					}
					await this.waitIdle(afterSeq);
				})().catch(() => {
					if (!this.lifetime.signal.aborted) this.fail("cancellation");
				}));
				return generation;
			}
			observeInput(event) {
				const pending = this.pendingInput;
				if (!pending || event.type !== "agent/inbox/spliced") return;
				const splice = event.data, occurrence = pending.occurrence, removed = splice.removedCount ?? 0;
				if (occurrence?.target === splice.target && pending.outcome === "queued" && occurrence.index >= splice.start) {
					if (occurrence.index < splice.start + removed) pending.outcome = splice.outcome === "canceled" ? "canceled" : "claimed";
					else occurrence.index += splice.inserted.length - removed;
				}
				for (const [index, message] of splice.inserted.entries()) {
					if (message.source.kind !== "user" || !("rpcId" in message.source) || message.source.rpcId !== pending.requestId) continue;
					pending.occurrence = {
						id: message.id,
						target: splice.target,
						index: splice.start + index
					};
					pending.outcome = "queued";
				}
			}
			wasClaimed(input) {
				return input.outcome === "claimed";
			}
			waitIdle(afterSeq) {
				const session = this.binding.session;
				const settled = () => !session.getSnapshot().running && (afterSeq === void 0 || this.lastTurnEndSeq > afterSeq);
				if (settled() || this.lifetime.signal.aborted) return Promise.resolve();
				return new Promise((resolve) => {
					let observedEnd = this.lastTurnEndSeq;
					const done = () => {
						disposeStatus();
						disposeEvents();
						this.lifetime.signal.removeEventListener("abort", done);
						resolve();
					};
					const check = () => {
						if (!session.getSnapshot().running && (afterSeq === void 0 || observedEnd > afterSeq)) done();
					};
					const disposeStatus = session.subscribe(check);
					const disposeEvents = this.binding.eventSource.subscribe(() => {
						const change = this.binding.eventSource.getSnapshot().change;
						if (change.kind === "append") {
							for (const { event } of change.entries) if (event.type === "turn/end") observedEnd = Math.max(observedEnd, event.seq);
						}
						check();
					});
					this.lifetime.signal.addEventListener("abort", done, { once: true });
					if (settled() || this.lifetime.signal.aborted) done();
				});
			}
			withLifetime(operation) {
				return new Promise((resolve, reject) => {
					const abort = () => {
						reject(new DOMException("Voice call ended", "AbortError"));
					};
					this.lifetime.signal.addEventListener("abort", abort, { once: true });
					operation.then((value) => {
						this.lifetime.signal.removeEventListener("abort", abort);
						if (this.stopped()) abort();
						else resolve(value);
					}, (error) => {
						this.lifetime.signal.removeEventListener("abort", abort);
						reject(error instanceof Error ? error : new Error("Voice operation failed", { cause: error }));
					});
					if (this.lifetime.signal.aborted) abort();
				});
			}
			recognize(samples, generation) {
				if (this.lifetime.signal.aborted) return;
				if (this.queuedUtterances >= 2) {
					this.fail("backlog");
					return;
				}
				this.queuedUtterances++;
				this.recognitionTail = this.track(this.recognitionTail.then(async () => {
					try {
						if (this.stopped() || generation !== this.generation) return;
						this.publishLive("recognizing");
						const recognition = new AbortController();
						this.recognition = recognition;
						const signal = AbortSignal.any([recognition.signal, this.lifetime.signal]);
						const result = await this.remote.transcribe({ wavBase64: base64(encodeUtterance(samples)) }, signal);
						if (signal.aborted || generation !== this.generation) return;
						if (!result.ok) {
							this.fail("recognition");
							return;
						}
						const text = result.value.text.trim();
						if (text) this.transcriptParts.push(text);
					} catch (_error) {
						if (!this.lifetime.signal.aborted && generation === this.generation) this.fail("recognition");
					} finally {
						this.queuedUtterances--;
						await this.submitTranscript(generation);
					}
				}));
			}
			async submitTranscript(generation) {
				await this.cancellation;
				if (this.stopped() || generation !== this.generation || this.recording || this.queuedUtterances > 0) return;
				const text = this.transcriptParts.join(" ").trim();
				this.transcriptParts = [];
				if (!text) {
					this.publishLive("listening");
					return;
				}
				const submission = this.binding.session.beginSubmission({
					text,
					mode: "queue",
					attachments: []
				});
				this.pendingInput = {
					requestId: submission.requestId,
					afterSeq: this.eventSeq,
					outcome: "unseen"
				};
				this.output?.expect(submission.requestId);
				this.publishLive("thinking");
				this.admission = (async () => {
					try {
						if (!(await this.binding.session.prompt([{
							type: "text",
							text
						}], "queue", this.lifetime.signal, submission.requestId)).ok && !this.lifetime.signal.aborted) this.fail("submission");
					} catch (_error) {
						submission.abandon();
						if (!this.lifetime.signal.aborted) this.fail("submission");
					}
				})();
				await this.admission;
			}
			speak(text, sampleRate) {
				const signal = this.speech.signal;
				const stopped = () => signal.aborted || this.stopped();
				this.speaking++;
				this.speechTail = this.track(this.speechTail.then(async () => {
					if (stopped()) return;
					let stream;
					let operation = "synthesis";
					try {
						stream = this.remote.synthesize({ text }, signal);
						this.publishLive("speaking");
						for await (const chunk of stream) {
							if (stopped()) break;
							operation = "playback";
							this.audio.append(chunk.audio, chunk.sampleRate ?? sampleRate);
							operation = "synthesis";
						}
						operation = "playback";
						await this.audio.drain();
					} catch (_error) {
						if (stopped()) return;
						if (operation === "playback") {
							this.fail("playback");
							return;
						}
						try {
							this.audio.stopPlayback();
						} catch (_playbackError) {
							this.fail("playback");
							return;
						}
						this.warning = "synthesis";
						this.publishLive(this.binding.session.getSnapshot().running ? "thinking" : "listening");
					} finally {
						stream?.dispose();
					}
				}).finally(() => {
					this.speaking--;
					if (this.speaking === 0 && this.queuedUtterances === 0 && !this.binding.session.getSnapshot().running) this.publishLive("listening");
				}));
			}
			stopSpeech() {
				this.speech.abort();
				this.speech = new AbortController();
				this.audio.stopPlayback();
			}
			stopped() {
				return this.lifetime.signal.aborted;
			}
			publishLive(phase) {
				if (!this.lifetime.signal.aborted) this.publish({
					phase: this.paused ? "paused" : phase,
					...this.warning === void 0 ? {} : { warning: this.warning }
				});
			}
			/**
			* Keep the call paused while its page is hidden.
			* @param hidden - whether the owning page is hidden.
			* @returns after capture and playback reach the requested state.
			*/
			async setBackgrounded(hidden) {
				if (this.stopped()) return;
				if (hidden) {
					if (this.backgroundPause !== void 0) return;
					const lease = Symbol("background");
					this.backgroundPause = lease;
					await this.acquirePause(lease);
					return;
				}
				const lease = this.backgroundPause;
				if (lease === void 0) return;
				this.backgroundPause = void 0;
				await this.releasePause(lease);
			}
			/**
			* Pause microphone admission and audio without cancelling Agent work.
			* @returns a resume command for the same still-live call.
			*/
			async pauseForPreview() {
				if (this.stopped()) return async () => {};
				const lease = Symbol("preview");
				await this.acquirePause(lease);
				let released = false;
				return async () => {
					if (released) return;
					released = true;
					await this.releasePause(lease);
				};
			}
			async acquirePause(lease) {
				const wasPaused = this.paused;
				this.pauseLeases.add(lease);
				if (!wasPaused) {
					this.recording = false;
					this.transcriptParts = [];
					this.generation++;
					this.recognition?.abort();
					this.vad?.reset();
				}
				this.publishLive("listening");
				try {
					await this.synchronizeAudio();
				} catch (error) {
					if (!this.stopped()) this.fail("playback");
					throw error;
				}
			}
			async releasePause(lease) {
				if (this.stopped() || !this.pauseLeases.delete(lease)) return;
				try {
					await this.synchronizeAudio();
				} catch (error) {
					if (!this.stopped()) this.fail("playback");
					throw error;
				}
			}
			synchronizeAudio() {
				const operation = this.audioTransitions.then(async () => {
					if (this.stopped() || !this.audioReady) return;
					const shouldPause = this.paused;
					if (shouldPause === this.audioPaused) return;
					if (shouldPause) await this.audio.pause();
					else await this.audio.resume();
					if (this.stopped()) return;
					this.audioPaused = shouldPause;
					if (!shouldPause) this.publishLive(this.speaking > 0 ? "speaking" : this.binding.session.getSnapshot().running ? "thinking" : "listening");
				});
				this.audioTransitions = operation.catch((error) => {});
				return operation;
			}
			fail(failure) {
				if (this.lifetime.signal.aborted) return;
				this.publish({ phase: "stopping" });
				this.dispose(false).then(() => {
					this.publish({
						phase: "error",
						failure
					});
				}, () => {
					this.publish({
						phase: "error",
						failure: "microphone"
					});
				});
			}
			track(task) {
				this.tasks.add(task);
				task.finally(() => {
					this.tasks.delete(task);
				}).catch(() => {});
				return task;
			}
			/**
			* Stop self-owned audio and requests without cancelling already submitted Agent work.
			* @param showIdle - clear call feedback on explicit hangup; false preserves an error.
			* @returns after self-owned work settles.
			*/
			dispose(showIdle = true) {
				if (this.disposal) return this.disposal;
				this.lifetime.abort();
				this.speech.abort();
				this.disposeEvents();
				this.disposeStatus();
				if (showIdle) this.publish({ phase: "stopping" });
				const closing = this.audioTransitions.then(() => this.audio.dispose());
				this.disposal = (async () => {
					try {
						try {
							await closing;
						} finally {
							await Promise.allSettled([...this.tasks]);
						}
						if (showIdle) this.publish({ phase: "idle" });
					} finally {
						this.release();
					}
				})();
				return this.disposal;
			}
		};
		// src/client/locales.ts
		/** Dictionary namespace for voice conversation controls. */
		const NS = "voice-conversation";
		/** English dictionary and key source. */
		const en = {
			start: "Start voice call",
			hangup: "Hang up voice call",
			retry: "Retry voice call",
			paused: "Paused for preview",
			connecting: "Connecting…",
			listening: "Listening",
			recognizing: "Recognizing…",
			thinking: "Thinking…",
			speaking: "Speaking…",
			stopping: "Ending call…",
			unavailable: "Voice calls need a browser with AudioWorklet and microphone access. Try a supported browser.",
			permission: "Microphone access is blocked. Allow it in browser and system settings, then retry.",
			microphone: "The microphone stopped. Check your input device, then retry the call.",
			playback: "Audio playback failed. Check the audio output, then retry the call.",
			connection: "The speech connection failed. Check the voice plugin settings and connection, then retry.",
			recognition: "Speech recognition failed. Check the speech service settings, then retry the call.",
			synthesis: "This sentence could not be spoken. The call continues; check speech settings if this repeats.",
			submission: "The voice message could not be confirmed. Check the conversation before retrying.",
			cancellation: "The running response could not be stopped. Use Stop in the conversation before retrying the call.",
			backlog: "Speech recognition could not keep up. The call stopped; retry with shorter phrases."
		};
		/** Chinese call controls, checked against the English keys. */
		const zh = {
			start: "开始语音通话",
			hangup: "挂断语音通话",
			retry: "重试语音通话",
			paused: "试听暂停中",
			connecting: "连接中…",
			listening: "正在聆听",
			recognizing: "识别中…",
			thinking: "思考中…",
			speaking: "正在播报…",
			stopping: "正在挂断…",
			unavailable: "语音通话需要支持 AudioWorklet 和麦克风的浏览器，请更换浏览器后重试",
			permission: "麦克风权限已关闭，请在浏览器和系统设置中允许访问后重试",
			microphone: "麦克风已中断，请检查输入设备后重试通话",
			playback: "音频播放失败，请检查输出设备后重试通话",
			connection: "语音服务连接失败，请检查语音插件设置和网络后重试",
			recognition: "语音识别失败，请检查语音服务配置后重试通话",
			synthesis: "本句播报失败，通话仍在继续；反复出现时请检查语音服务",
			submission: "无法确认语音消息是否已发送，请先检查会话再重试",
			cancellation: "无法停止当前回复，请先在会话中停止任务，再重试通话",
			backlog: "语音识别未能及时完成，通话已停止，请重试并缩短每次发言"
		};
		/** Japanese call controls and recovery advice. */
		const ja = {
			paused: "試聴のため一時停止中",
			start: "音声通話を開始",
			hangup: "音声通話を終了",
			retry: "音声通話を再試行",
			connecting: "接続中…",
			listening: "聞き取り中",
			recognizing: "認識中…",
			thinking: "思考中…",
			speaking: "読み上げ中…",
			stopping: "通話を終了中…",
			unavailable: "音声通話には AudioWorklet とマイクに対応したブラウザーが必要です。対応するブラウザーで再試行してください。",
			permission: "マイクへのアクセスがブロックされています。ブラウザーとシステムの設定で許可してから再試行してください。",
			microphone: "マイクが停止しました。入力デバイスを確認してから通話を再試行してください。",
			playback: "音声を再生できませんでした。出力デバイスを確認してから通話を再試行してください。",
			connection: "音声サービスに接続できませんでした。音声プラグインの設定と接続を確認してから再試行してください。",
			recognition: "音声を認識できませんでした。音声サービスの設定を確認してから通話を再試行してください。",
			synthesis: "この文を読み上げられませんでした。通話は続きます。繰り返す場合は音声サービスの設定を確認してください。",
			submission: "音声メッセージの送信を確認できませんでした。再試行する前に会話を確認してください。",
			cancellation: "実行中の応答を停止できませんでした。会話の停止操作でタスクを止めてから通話を再試行してください。",
			backlog: "音声認識が追いつかず通話が停止しました。発言を短くして再試行してください。"
		};
		/** Spanish call controls and recovery advice. */
		const es = {
			paused: "En pausa para la prueba",
			start: "Iniciar llamada de voz",
			hangup: "Colgar llamada de voz",
			retry: "Reintentar llamada de voz",
			connecting: "Conectando…",
			listening: "Escuchando",
			recognizing: "Reconociendo…",
			thinking: "Pensando…",
			speaking: "Hablando…",
			stopping: "Finalizando llamada…",
			unavailable: "Las llamadas de voz necesitan un navegador compatible con AudioWorklet y acceso al micrófono. Prueba un navegador compatible.",
			permission: "El acceso al micrófono está bloqueado. Permítelo en los ajustes del navegador y del sistema y vuelve a intentarlo.",
			microphone: "El micrófono se detuvo. Comprueba el dispositivo de entrada y vuelve a intentar la llamada.",
			playback: "No se pudo reproducir el audio. Comprueba la salida de audio y vuelve a intentar la llamada.",
			connection: "Falló la conexión de voz. Comprueba los ajustes del plugin de voz y la conexión y vuelve a intentarlo.",
			recognition: "Falló el reconocimiento de voz. Comprueba los ajustes del servicio de voz y vuelve a intentar la llamada.",
			synthesis: "No se pudo leer esta frase. La llamada continúa; si se repite, comprueba los ajustes del servicio de voz.",
			submission: "No se pudo confirmar el mensaje de voz. Comprueba la conversación antes de volver a intentarlo.",
			cancellation: "No se pudo detener la respuesta en curso. Usa Detener en la conversación antes de volver a intentar la llamada.",
			backlog: "El reconocimiento de voz no pudo seguir el ritmo y la llamada se detuvo. Vuelve a intentarlo con frases más cortas."
		};
		/** French call controls and recovery advice. */
		const fr = {
			paused: "En pause pour l’essai",
			start: "Démarrer un appel vocal",
			hangup: "Raccrocher l’appel vocal",
			retry: "Réessayer l’appel vocal",
			connecting: "Connexion…",
			listening: "À l’écoute",
			recognizing: "Reconnaissance…",
			thinking: "Réflexion…",
			speaking: "Lecture vocale…",
			stopping: "Fin de l’appel…",
			unavailable: "Les appels vocaux nécessitent un navigateur compatible avec AudioWorklet et l’accès au microphone. Essayez un navigateur compatible.",
			permission: "L’accès au microphone est bloqué. Autorisez-le dans les paramètres du navigateur et du système, puis réessayez.",
			microphone: "Le microphone s’est arrêté. Vérifiez le périphérique d’entrée, puis réessayez l’appel.",
			playback: "La lecture audio a échoué. Vérifiez la sortie audio, puis réessayez l’appel.",
			connection: "La connexion vocale a échoué. Vérifiez les paramètres du plugin vocal et la connexion, puis réessayez.",
			recognition: "La reconnaissance vocale a échoué. Vérifiez les paramètres du service vocal, puis réessayez l’appel.",
			synthesis: "Cette phrase n’a pas pu être lue. L’appel continue ; si cela se répète, vérifiez les paramètres du service vocal.",
			submission: "Le message vocal n’a pas pu être confirmé. Vérifiez la conversation avant de réessayer.",
			cancellation: "La réponse en cours n’a pas pu être arrêtée. Utilisez Arrêter dans la conversation avant de réessayer l’appel.",
			backlog: "La reconnaissance vocale n’a pas suivi le rythme et l’appel s’est arrêté. Réessayez avec des phrases plus courtes."
		};
		/** German call controls and recovery advice. */
		const de = {
			paused: "Für die Vorschau pausiert",
			start: "Sprachanruf starten",
			hangup: "Sprachanruf beenden",
			retry: "Sprachanruf erneut versuchen",
			connecting: "Verbindung wird hergestellt…",
			listening: "Hört zu",
			recognizing: "Erkennung läuft…",
			thinking: "Denkt nach…",
			speaking: "Spricht…",
			stopping: "Anruf wird beendet…",
			unavailable: "Sprachanrufe erfordern einen Browser mit AudioWorklet und Mikrofonzugriff. Versuchen Sie einen unterstützten Browser.",
			permission: "Der Mikrofonzugriff ist blockiert. Erlauben Sie ihn in den Browser- und Systemeinstellungen und versuchen Sie es erneut.",
			microphone: "Das Mikrofon wurde unterbrochen. Prüfen Sie das Eingabegerät und versuchen Sie den Anruf erneut.",
			playback: "Die Audiowiedergabe ist fehlgeschlagen. Prüfen Sie die Audioausgabe und versuchen Sie den Anruf erneut.",
			connection: "Die Sprachverbindung ist fehlgeschlagen. Prüfen Sie die Einstellungen des Sprachplugins und die Verbindung und versuchen Sie es erneut.",
			recognition: "Die Spracherkennung ist fehlgeschlagen. Prüfen Sie die Einstellungen des Sprachdienstes und versuchen Sie den Anruf erneut.",
			synthesis: "Dieser Satz konnte nicht vorgelesen werden. Der Anruf läuft weiter; prüfen Sie bei Wiederholung die Spracheinstellungen.",
			submission: "Die Sprachnachricht konnte nicht bestätigt werden. Prüfen Sie das Gespräch vor einem erneuten Versuch.",
			cancellation: "Die laufende Antwort konnte nicht gestoppt werden. Verwenden Sie zuerst Stopp im Gespräch und versuchen Sie dann den Anruf erneut.",
			backlog: "Die Spracherkennung kam nicht nach und der Anruf wurde beendet. Versuchen Sie es mit kürzeren Sätzen erneut."
		};
		/** Russian call controls and recovery advice. */
		const ru = {
			paused: "Приостановлено для прослушивания",
			start: "Начать голосовой звонок",
			hangup: "Завершить голосовой звонок",
			retry: "Повторить голосовой звонок",
			connecting: "Подключение…",
			listening: "Слушаю",
			recognizing: "Распознавание…",
			thinking: "Обдумывание…",
			speaking: "Озвучивание…",
			stopping: "Завершение звонка…",
			unavailable: "Для голосовых звонков нужен браузер с AudioWorklet и доступом к микрофону. Попробуйте поддерживаемый браузер.",
			permission: "Доступ к микрофону заблокирован. Разрешите его в настройках браузера и системы и повторите попытку.",
			microphone: "Микрофон отключился. Проверьте устройство ввода и повторите звонок.",
			playback: "Не удалось воспроизвести звук. Проверьте устройство вывода и повторите звонок.",
			connection: "Не удалось подключиться к голосовому сервису. Проверьте настройки голосового плагина и соединение и повторите попытку.",
			recognition: "Не удалось распознать речь. Проверьте настройки голосового сервиса и повторите звонок.",
			synthesis: "Не удалось озвучить эту фразу. Звонок продолжается; если ошибка повторяется, проверьте настройки голосового сервиса.",
			submission: "Не удалось подтвердить отправку голосового сообщения. Проверьте разговор перед повторной попыткой.",
			cancellation: "Не удалось остановить текущий ответ. Нажмите «Остановить» в разговоре перед повторным звонком.",
			backlog: "Распознавание речи не успевало за разговором, и звонок завершился. Повторите попытку с более короткими фразами."
		};
		/** Portuguese call controls and recovery advice. */
		const pt = {
			paused: "Em pausa para o teste",
			start: "Iniciar chamada de voz",
			hangup: "Encerrar chamada de voz",
			retry: "Tentar chamada de voz novamente",
			connecting: "Conectando…",
			listening: "Ouvindo",
			recognizing: "Reconhecendo…",
			thinking: "Pensando…",
			speaking: "Falando…",
			stopping: "Encerrando chamada…",
			unavailable: "As chamadas de voz precisam de um navegador com AudioWorklet e acesso ao microfone. Tente um navegador compatível.",
			permission: "O acesso ao microfone está bloqueado. Permita-o nas configurações do navegador e do sistema e tente novamente.",
			microphone: "O microfone parou. Verifique o dispositivo de entrada e tente a chamada novamente.",
			playback: "A reprodução de áudio falhou. Verifique a saída de áudio e tente a chamada novamente.",
			connection: "A conexão de voz falhou. Verifique as configurações do plugin de voz e a conexão e tente novamente.",
			recognition: "O reconhecimento de fala falhou. Verifique as configurações do serviço de voz e tente a chamada novamente.",
			synthesis: "Não foi possível ler esta frase. A chamada continua; se isso se repetir, verifique as configurações do serviço de voz.",
			submission: "Não foi possível confirmar a mensagem de voz. Verifique a conversa antes de tentar novamente.",
			cancellation: "Não foi possível interromper a resposta em andamento. Use Parar na conversa antes de tentar a chamada novamente.",
			backlog: "O reconhecimento de fala não acompanhou o ritmo e a chamada foi encerrada. Tente novamente com frases mais curtas."
		};
		// \0dsh-voice-css:src/client/VoiceConversation.module.css.mjs
		const css$2 = ".FDehya_row{align-items:center;gap:8px;min-width:0;max-width:100%;display:flex}.FDehya_row>:last-child{flex:none}.FDehya_status{overflow-wrap:anywhere;min-width:0;color:var(--dsw-alias-label-secondary);align-items:center;gap:8px;font-size:12px;display:flex}.FDehya_error{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;font-size:12px}[data-composer-card]:has([data-voice-active]) [data-input-scroll]{display:none}.FDehya_call{--voice-level:0;flex-direction:column;justify-content:center;align-items:center;gap:14px;width:100%;min-height:176px;padding:20px 16px;display:flex}.FDehya_bars{height:54px;color:var(--dsw-alias-label-primary);justify-content:center;align-items:center;gap:5px;display:flex}.FDehya_bars span{--amplitude:18px;width:4px;height:calc(8px + var(--voice-level) * var(--amplitude));opacity:.85;background:currentColor;border-radius:4px;transition:height 80ms ease-out;display:block}.FDehya_bars span:nth-child(2),.FDehya_bars span:nth-child(4){--amplitude:32px}.FDehya_bars span:nth-child(3){--amplitude:42px}.FDehya_call[data-voice-conversation=thinking] .FDehya_bars span,.FDehya_call[data-voice-conversation=recognizing] .FDehya_bars span{height:8px;animation:1.6s ease-in-out infinite FDehya_voice-wait}.FDehya_call[data-voice-conversation=speaking] .FDehya_bars span{height:calc(12px + var(--amplitude) * .5);animation:.9s ease-in-out infinite alternate FDehya_voice-answer}.FDehya_call .FDehya_bars span:nth-child(2){animation-delay:-1.1s}.FDehya_call .FDehya_bars span:nth-child(3){animation-delay:-.7s}.FDehya_call .FDehya_bars span:nth-child(4){animation-delay:-.3s}.FDehya_call .FDehya_bars span:nth-child(5){animation-delay:-.9s}.FDehya_call[data-voice-conversation=paused] .FDehya_bars span,.FDehya_call[data-voice-conversation=stopping] .FDehya_bars span{opacity:.3;height:8px;animation:none}.FDehya_call button{color:var(--dsw-alias-state-error-primary);border-radius:24px;gap:8px}@keyframes FDehya_voice-wait{50%{opacity:.3}}@keyframes FDehya_voice-answer{to{height:8px}}@media (prefers-reduced-motion:reduce){.FDehya_call .FDehya_bars span{height:8px;transition:none;animation:none}}";
		const tagId$2 = "@deepseek-ai/dsh-client-ui-voice-conversation/src/client/VoiceConversation.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$2) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@deepseek-ai/dsh-client-ui-voice-conversation";
			tag.dataset.pluginCss = tagId$2;
			tag.textContent = css$2;
			document.head.appendChild(tag);
		}
		var VoiceConversation_module_css_default = {
			"bars": "FDehya_bars",
			"call": "FDehya_call",
			"error": "FDehya_error",
			"row": "FDehya_row",
			"status": "FDehya_status",
			"voice-answer": "FDehya_voice-answer",
			"voice-wait": "FDehya_voice-wait"
		};
		// src/client/VoiceConversation.tsx
		/** Compact call activity within the existing composer toolbar. */
		/** Phone handset for starting and ending a voice call. */
		function PhoneIcon({ hangup = false }) {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "18",
				height: "18",
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.5",
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": "true",
				focusable: "false",
				style: hangup ? { transform: "rotate(135deg)" } : void 0,
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", { d: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.6A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.8 2.1Z" })
			});
		}
		/** Render a call action, its in-place state, and recoverable failures. */
		function VoiceConversation({ sessionId, locked, onActiveChange, start, hangup, useVoiceCalls, t }) {
			const panel = (0, react.useRef)(null);
			const state = useVoiceCalls((calls) => calls.get(sessionId));
			const active = state !== void 0 && state.phase !== "idle" && state.phase !== "error";
			(0, react.useEffect)(() => {
				if (!active) return;
				return subscribeVoiceLevel(sessionId, (level) => {
					panel.current?.style.setProperty("--voice-level", String(level));
				});
			}, [active, sessionId]);
			(0, react.useEffect)(() => {
				onActiveChange(active);
				return () => {
					onActiveChange(false);
				};
			}, [active, onActiveChange]);
			(0, react.useEffect)(() => () => {
				hangup(sessionId);
			}, [sessionId, hangup]);
			if (state === void 0 || state.phase === "idle" || state.phase === "error") return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: VoiceConversation_module_css_default.row,
				"data-voice-conversation": state?.phase ?? "idle",
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
					label: t(state?.phase === "error" ? "retry" : "start"),
					portal: true,
					side: "top",
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						type: "button",
						size: "sm",
						disabled: locked,
						"aria-label": t(state?.phase === "error" ? "retry" : "start"),
						onClick: () => {
							start(sessionId);
						},
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(PhoneIcon, {})
					})
				}), state?.phase === "error" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
					className: VoiceConversation_module_css_default.error,
					role: "alert",
					children: t(state.failure)
				})]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				ref: panel,
				className: VoiceConversation_module_css_default.call,
				"data-voice-active": true,
				"data-voice-conversation": state.phase,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: VoiceConversation_module_css_default.bars,
						"aria-hidden": "true",
						"data-voice-bars": true,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: VoiceConversation_module_css_default.status,
						role: "status",
						children: t(state.phase)
					}),
					state.warning && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						className: VoiceConversation_module_css_default.error,
						role: "alert",
						children: t(state.warning)
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
						label: t("hangup"),
						portal: true,
						side: "top",
						children: /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							type: "button",
							size: "sm",
							disabled: state.phase === "stopping",
							"aria-label": t("hangup"),
							onClick: () => {
								hangup(sessionId);
							},
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(PhoneIcon, { hangup: true }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("hangup") })]
						})
					})
				]
			});
		}
		// src/client/settings-controller.ts
		/** Draft voice preferences, local volume, and one independently cancellable preview. */
		function gain(value) {
			return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
		}
		/**
		* Create this client's persisted playback gain; Host and Session data are excluded.
		* @returns one store for the plugin's entire mounted lifetime.
		*/
		function createVoiceVolume() {
			const store = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({ volume: 1 }, { persist: { name: "dsh.voice-conversation.volume.v1" } });
			store.set({ volume: gain(store.getSnapshot().volume) });
			return store;
		}
		/** One settings owner, shared by the General row and the root overlay. */
		var VoiceSettingsController = class {
			dependencies;
			/** Shared observable draft and operation state for the row and dialog. */
			state = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({
				open: false,
				example: "",
				busy: false,
				preview: false,
				writable: false
			});
			lifetime = new AbortController();
			panel = new AbortController();
			form;
			revision;
			resetFields = false;
			tasks = /* @__PURE__ */ new Set();
			preview;
			disposal;
			constructor(dependencies) {
				this.dependencies = dependencies;
			}
			/**
			* Open a fresh draft without changing saved preferences.
			* @param example - locale-owned default preview text.
			*/
			open(example) {
				if (this.lifetime.signal.aborted || this.state.getSnapshot().open) return;
				this.panel = new AbortController();
				this.resetFields = false;
				this.state.set({
					open: true,
					example,
					busy: false,
					preview: this.preview !== void 0,
					writable: false
				});
				const signal = AbortSignal.any([this.panel.signal, this.lifetime.signal]);
				this.track((async () => {
					try {
						const result = await this.untilAborted(this.dependencies.remote.catalog(signal), signal);
						if (!result.ok) throw result.error;
						await this.untilAborted(this.dependencies.ensure(), signal);
						if (signal.aborted) return;
						const catalog = result.value;
						let credentials;
						if (catalog.credentialRefs && this.dependencies.credentials) {
							const refs = catalog.credentialRefs;
							const infos = await this.untilAborted(this.dependencies.credentials.describe(Object.values(refs)), signal);
							credentials = {
								apiKey: {
									ref: refs.apiKey,
									...infos[refs.apiKey]
								},
								appId: {
									ref: refs.appId,
									...infos[refs.appId]
								},
								accessToken: {
									ref: refs.accessToken,
									...infos[refs.accessToken]
								}
							};
						}
						this.form = catalog.settingsNamespace === void 0 ? void 0 : this.dependencies.form(catalog.settingsNamespace);
						const saved = this.form?.getSnapshot();
						this.revision = saved?.revision;
						const values = saved?.status === "ready" && saved.value !== void 0 ? saved.value : {
							asrProvider: catalog.asrProvider,
							ttsProvider: catalog.ttsProvider,
							deepseekSpeaker: catalog.deepseekSpeaker,
							...catalog.voice,
							threshold: catalog.threshold,
							minSpeechMs: catalog.minSpeechMs
						};
						this.state.update((state) => {
							state.credentials = credentials;
							state.credentialDraft = {};
							state.catalog = catalog;
							state.draft = {
								...values,
								volume: gain(this.dependencies.volume.getSnapshot().volume)
							};
							state.writable = saved?.status === "ready" && saved.writable;
						});
					} catch (_error) {
						if (!signal.aborted) this.state.update((state) => {
							state.failure = "loadError";
						});
					}
				})());
			}
			/** Keep a new secret only until Apply, Cancel, or disposal; saved values are never read. */
			editCredential(key, value) {
				if (this.state.getSnapshot().busy) return;
				this.state.update((state) => {
					state.credentialDraft ??= {};
					state.credentialDraft[key] = value;
				});
			}
			/**
			* Stage one field; only Apply sends Host writes.
			* @param key - editable draft field.
			* @param value - next typed value.
			*/
			edit(key, value) {
				if (this.state.getSnapshot().busy) return;
				this.resetFields = false;
				this.state.update((state) => {
					if (!state.draft) return;
					state.draft[key] = value;
					if (key === "speaker") {
						const speaker = state.catalog?.voices.find((voice) => voice.speaker === value);
						if (speaker && !speaker.styles.includes(state.draft.style)) state.draft.style = "natural";
					}
					state.failure = void 0;
				});
			}
			/**
			* Change only the text sent to the next preview request.
			* @param text - user-editable sample text, never a Session message.
			*/
			example(text) {
				this.state.update((state) => {
					state.example = text;
				});
			}
			/** Stage inherited profile values and unity device gain. */
			defaults() {
				const current = this.state.getSnapshot(), namespace = current.catalog?.settingsNamespace;
				if (!this.form || namespace === void 0 || current.busy) return;
				try {
					const base = this.dependencies.inherited(namespace, this.form.getSnapshot().base);
					this.resetFields = true;
					this.state.update((state) => {
						state.draft = {
							...base,
							volume: 1
						};
						state.failure = void 0;
					});
				} catch (_error) {
					this.state.update((state) => {
						state.failure = "loadError";
					});
				}
			}
			/**
			* Read accepted detection settings for each incoming microphone frame.
			* @param initial - catalog settings retained by the current call.
			* @returns saved detection values; drafts never change capture.
			*/
			detection(initial) {
				const saved = this.form?.getSnapshot().value;
				return saved === void 0 ? initial : {
					threshold: saved.threshold,
					minSpeechMs: saved.minSpeechMs
				};
			}
			/** Preview draft synthesis without acquiring a microphone or creating Session input. */
			play() {
				const state = this.state.getSnapshot();
				if (!state.open || !state.draft || !state.catalog || this.preview || state.busy || !state.example.trim()) return;
				const abort = new AbortController(), signal = AbortSignal.any([
					abort.signal,
					this.panel.signal,
					this.lifetime.signal
				]);
				const audio = this.dependencies.audio(() => gain(this.state.getSnapshot().draft?.volume ?? 1));
				const sampleRate = state.catalog.sampleRate;
				const activation = audio.activate();
				const pausing = this.dependencies.pauseCalls();
				const starting = Promise.all([activation, pausing]);
				const voice = {
					speaker: state.draft.speaker,
					speechRate: state.draft.speechRate,
					pitch: state.draft.pitch,
					style: state.draft.style
				};
				this.state.update((next) => {
					next.preview = true;
					next.failure = void 0;
				});
				const done = this.track((async () => {
					let resume;
					let stream;
					try {
						resume = (await this.untilAborted(starting, signal))[1];
						signal.throwIfAborted();
						stream = this.dependencies.remote.synthesize({
							text: state.example.trim(),
							voice,
							deepseekSpeaker: state.draft?.deepseekSpeaker
						}, signal);
						for await (const chunk of stream) {
							signal.throwIfAborted();
							audio.append(chunk.audio, chunk.sampleRate ?? sampleRate);
						}
						await audio.drain();
					} catch (_error) {
						if (!signal.aborted) this.state.update((next) => {
							next.failure = "previewError";
						});
					} finally {
						stream?.dispose();
						try {
							if (!resume) try {
								resume = await pausing;
							} catch (_pauseFailure) {}
							try {
								await audio.dispose();
							} finally {
								await resume?.();
							}
						} catch (_cleanupFailure) {
							if (!signal.aborted) this.state.update((next) => {
								next.failure = "previewError";
							});
						}
						this.preview = void 0;
						if (!this.lifetime.signal.aborted) this.state.update((next) => {
							next.preview = false;
						});
					}
				})());
				this.preview = {
					abort,
					audio,
					done
				};
			}
			/**
			* Stop and join preview transport, playback and paused-call restoration.
			* @returns after preview resources are released.
			*/
			async stop() {
				const preview = this.preview;
				if (!preview) return;
				preview.abort.abort();
				await Promise.allSettled([preview.audio.dispose(), preview.done]);
			}
			/**
			* Apply the staged Host fields atomically, then persist this client's volume.
			* @returns after acceptance or a visible failure.
			*/
			apply() {
				return this.track(this.save());
			}
			async save() {
				const current = this.state.getSnapshot(), draft = current.draft, form = this.form;
				if (!draft || !form || current.busy || !current.writable) return;
				this.state.update((state) => {
					state.busy = true;
					state.failure = void 0;
				});
				try {
					await this.stop();
					this.lifetime.signal.throwIfAborted();
					if (current.credentialDraft && current.credentials && this.dependencies.credentials) for (const key of [
						"apiKey",
						"appId",
						"accessToken"
					]) {
						const value = current.credentialDraft[key]?.trim();
						if (!value) continue;
						const info = current.credentials[key];
						if (!info.writable) throw new Error("Speech credential is read-only");
						await this.dependencies.credentials.set(info.ref, value);
						this.state.update((state) => {
							if (state.credentials) state.credentials[key].configured = true;
							if (state.credentialDraft) delete state.credentialDraft[key];
						});
					}
					const accepted = await form.mutate([
						"speaker",
						"speechRate",
						"pitch",
						"style",
						"threshold",
						"minSpeechMs",
						"asrProvider",
						"ttsProvider",
						"deepseekSpeaker"
					].flatMap((field) => this.resetFields ? [{
						op: "unset",
						path: [field]
					}] : draft[field] === void 0 ? [] : [{
						op: "set",
						path: [field],
						value: draft[field]
					}]), this.revision);
					if (this.lifetime.signal.aborted) return;
					if (!accepted) throw new Error("Voice preferences were refused");
					this.dependencies.volume.set({ volume: gain(draft.volume) });
					this.panel.abort();
					this.state.update((state) => {
						state.open = false;
						state.credentialDraft = {};
					});
				} catch (_error) {
					if (!this.lifetime.signal.aborted) this.state.update((state) => {
						state.failure = "saveError";
					});
				} finally {
					if (!this.lifetime.signal.aborted) this.state.update((state) => {
						state.busy = false;
					});
				}
			}
			/** Close and discard the draft, stopping preview without cancelling Agent work. */
			close() {
				if (this.state.getSnapshot().busy) return;
				this.panel.abort();
				this.state.update((state) => {
					state.open = false;
					state.credentialDraft = {};
				});
				this.track(this.stop());
			}
			track(task) {
				this.tasks.add(task);
				task.finally(() => {
					this.tasks.delete(task);
				}).catch(() => {});
				return task;
			}
			untilAborted(task, signal) {
				return new Promise((resolve, reject) => {
					const abort = () => {
						reject(new DOMException("Voice settings closed", "AbortError"));
					};
					signal.addEventListener("abort", abort, { once: true });
					task.then((value) => {
						signal.removeEventListener("abort", abort);
						if (!signal.aborted) resolve(value);
					}, (error) => {
						signal.removeEventListener("abort", abort);
						reject(error instanceof Error ? error : new Error("Voice settings failed", { cause: error }));
					});
					if (signal.aborted) abort();
				});
			}
			/**
			* Abort and join the panel's own work before its Remote dependency is released.
			* @returns after all owner tasks and preview resources settle.
			*/
			dispose() {
				this.disposal ??= (async () => {
					this.lifetime.abort();
					this.panel.abort();
					this.state.update((state) => {
						state.credentialDraft = {};
					});
					await this.stop();
					await Promise.allSettled([...this.tasks]);
				})();
				return this.disposal;
			}
		};
		// src/client/settings-locales.ts
		/** Settings dictionary namespace. */
		const SETTINGS_NS = "voice-conversation.settings";
		/** English settings copy and key source. */
		const settingsEn = {
			doubaoCredentials: "Doubao credentials",
			apiKey: "API key",
			appId: "App ID (legacy console)",
			accessToken: "Access token (legacy console)",
			configured: "Configured",
			notConfigured: "Not configured",
			keepCredential: "Leave empty to keep the saved value",
			enterCredential: "Enter your credential",
			credentialHint: "Use an API key, or both App ID and Access token for the legacy console. API key takes priority. Apply saves to the Host credential store; saved secrets are never displayed. Enable ASR/TTS resources in Volcengine. Restore defaults does not remove credentials.",
			credentialsUnavailable: "Credential controls are unavailable. Reopen settings after updating the Host.",
			asrProvider: "Speech recognition",
			ttsProvider: "Speech synthesis",
			doubao: "Doubao",
			providerHint: "DeepSeek uses your Harness DeepSeek API key. Enter your own Doubao credentials below. Apply provider changes before previewing; restart active calls.",
			rms: "RMS",
			milliseconds: "ms",
			title: "Voice call",
			open: "Voice settings",
			description: "Choose how the agent sounds and when speech interrupts it.",
			speaker: "Voice",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "Clear, warm female voice",
			vivi: "Vivi 2.0",
			viviDescription: "Bright, expressive female voice",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "Steady, relaxed male voice",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "Clear, youthful male voice",
			customDescription: "Custom voice configured by your speech service",
			speechRate: "Speech rate",
			volume: "Playback volume",
			volumeHint: "Saved in this client only. This does not change system volume.",
			example: "Preview text",
			exampleDefault: "Hello! I am ready to help. Let us explore your next idea together.",
			preview: "Preview voice",
			stop: "Stop preview",
			previewing: "Playing preview…",
			previewHint: "Preview uses these draft settings. During a call, microphone input and automatic replies pause until preview ends.",
			more: "More options",
			pitch: "Pitch",
			style: "Delivery",
			natural: "Natural",
			gentle: "Gentle",
			lively: "Lively",
			detection: "Speech detection",
			threshold: "Interruption sensitivity",
			thresholdHint: "Lower sensitivity needs louder speech. The RMS threshold also controls when recording starts.",
			lower: "Lower",
			higher: "Higher",
			minSpeech: "Continuous speech before triggering",
			minSpeechHint: "Shorter sounds are ignored. This delay applies to both interruption and automatic recording.",
			defaults: "Restore defaults",
			cancel: "Cancel",
			apply: "Apply",
			applying: "Applying…",
			close: "Close voice settings",
			loading: "Loading voice settings…",
			loadError: "Voice settings could not be loaded. Close and reopen to retry.",
			previewError: "The preview failed. Check the speech service and audio output, then retry.",
			saveError: "Some changes could not be saved. Credentials already accepted by the Host remain saved. Reopen settings to check and retry.",
			readonly: "Voice preferences are read-only in this profile.",
			changed: "Changes apply to the next spoken sentence."
		};
		/** Chinese settings copy checked against the English keys. */
		const settingsZh = {
			doubaoCredentials: "豆包 API 配置",
			apiKey: "API Key",
			appId: "App ID（旧控制台）",
			accessToken: "Access Token（旧控制台）",
			configured: "已配置",
			notConfigured: "未配置",
			keepCredential: "留空保留已保存的凭据",
			enterCredential: "填写你自己的凭据",
			credentialHint: "填写 API Key，或旧控制台的 App ID 与 Access Token。API Key 优先。点击应用后保存到宿主凭据库，已保存的密钥不会回显。请在火山引擎开通对应 ASR/TTS 资源。恢复默认不会删除凭据。",
			credentialsUnavailable: "凭据设置暂不可用，请更新宿主后重新打开设置。",
			asrProvider: "语音识别服务",
			ttsProvider: "语音合成服务",
			doubao: "豆包（火山引擎）",
			providerHint: "DeepSeek 复用 Harness 的 DeepSeek API Key；豆包可在下方填写自己的 API 凭据。更换厂商后请先应用再试听，并重新开始通话。",
			rms: "RMS",
			milliseconds: "毫秒",
			title: "语音通话",
			open: "语音设置",
			description: "选择 Agent 的声音，以及说话触发打断的条件",
			speaker: "音色",
			xiaohe: "小何 2.0",
			xiaoheDescription: "清晰温暖的女声",
			vivi: "Vivi 2.0",
			viviDescription: "明亮富有表现力的女声",
			yunzhou: "云舟 2.0",
			yunzhouDescription: "沉稳放松的男声",
			xiaotian: "小天 2.0",
			xiaotianDescription: "清晰年轻的男声",
			customDescription: "语音服务配置的自定义音色",
			speechRate: "语速",
			volume: "播放音量",
			volumeHint: "仅保存在当前客户端，不改变系统音量",
			example: "试听文本",
			exampleDefault: "你好！我准备好了，让我们一起探索你的下一个想法。",
			preview: "试听声音",
			stop: "停止试听",
			previewing: "正在试听…",
			previewHint: "试听使用当前草稿；通话中试听时暂停收音和自动播报，结束后恢复",
			more: "更多选项",
			pitch: "音高",
			style: "语气",
			natural: "自然",
			gentle: "温柔",
			lively: "活泼",
			detection: "说话检测",
			threshold: "打断灵敏度",
			thresholdHint: "灵敏度越低，需要更大声音才会触发；RMS 阈值也影响自动开始录音",
			lower: "低",
			higher: "高",
			minSpeech: "持续说话多久才触发",
			minSpeechHint: "未达到时长的短音会被忽略；此延迟同时作用于打断和自动起录",
			defaults: "恢复默认",
			cancel: "取消",
			apply: "应用",
			applying: "正在应用…",
			close: "关闭语音设置",
			loading: "正在加载语音设置…",
			loadError: "无法加载语音设置，请关闭后重新打开重试",
			previewError: "试听失败，请检查语音服务和音频输出后重试",
			saveError: "部分设置未保存；已被宿主接受的凭据会保留，请重新打开检查后重试",
			readonly: "当前配置中的语音参数为只读",
			changed: "更改从下一段播报开始生效"
		};
		/** Japanese voice preferences and preview controls. */
		const settingsJa = {
			doubaoCredentials: settingsEn.doubaoCredentials,
			apiKey: settingsEn.apiKey,
			appId: settingsEn.appId,
			accessToken: settingsEn.accessToken,
			configured: settingsEn.configured,
			notConfigured: settingsEn.notConfigured,
			keepCredential: settingsEn.keepCredential,
			enterCredential: settingsEn.enterCredential,
			credentialHint: settingsEn.credentialHint,
			credentialsUnavailable: settingsEn.credentialsUnavailable,
			asrProvider: settingsEn.asrProvider,
			ttsProvider: settingsEn.ttsProvider,
			doubao: settingsEn.doubao,
			providerHint: settingsEn.providerHint,
			rms: "RMS",
			milliseconds: "ミリ秒",
			title: "音声通話",
			open: "音声設定",
			description: "エージェントの声と、発話で応答を中断する条件を設定します。",
			speaker: "声",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "明瞭で温かい女性の声",
			vivi: "Vivi 2.0",
			viviDescription: "明るく表情豊かな女性の声",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "落ち着いた穏やかな男性の声",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "明瞭で若々しい男性の声",
			customDescription: "音声サービスに設定されたカスタム音声",
			speechRate: "話す速さ",
			volume: "再生音量",
			volumeHint: "このクライアントにのみ保存されます。システムの音量は変わりません。",
			example: "試聴テキスト",
			exampleDefault: "こんにちは！お手伝いする準備ができました。次のアイデアを一緒に考えましょう。",
			preview: "声を試聴",
			stop: "試聴を停止",
			previewing: "試聴中…",
			previewHint: "試聴には編集中の設定を使います。通話中は、試聴が終わるまでマイク入力と自動読み上げを一時停止します。",
			more: "その他の設定",
			pitch: "声の高さ",
			style: "話し方",
			natural: "自然",
			gentle: "優しい",
			lively: "活発",
			detection: "発話検出",
			threshold: "中断の感度",
			thresholdHint: "感度が低いほど大きな声が必要です。RMS しきい値は録音の開始にも使われます。",
			lower: "低い",
			higher: "高い",
			minSpeech: "検出までに必要な連続発話",
			minSpeechHint: "短い音は無視されます。この待ち時間は中断と自動録音の両方に適用されます。",
			defaults: "既定値に戻す",
			cancel: "キャンセル",
			apply: "適用",
			applying: "適用中…",
			close: "音声設定を閉じる",
			loading: "音声設定を読み込み中…",
			loadError: "音声設定を読み込めませんでした。閉じてから開き直してください。",
			previewError: "試聴できませんでした。音声サービスと音声出力を確認して再試行してください。",
			saveError: "設定を保存できませんでした。パネルを開き直して現在の値を読み込み、再試行してください。",
			readonly: "このプロファイルの音声設定は読み取り専用です。",
			changed: "変更は次の読み上げから適用されます。"
		};
		/** Spanish voice preferences and preview controls. */
		const settingsEs = {
			doubaoCredentials: settingsEn.doubaoCredentials,
			apiKey: settingsEn.apiKey,
			appId: settingsEn.appId,
			accessToken: settingsEn.accessToken,
			configured: settingsEn.configured,
			notConfigured: settingsEn.notConfigured,
			keepCredential: settingsEn.keepCredential,
			enterCredential: settingsEn.enterCredential,
			credentialHint: settingsEn.credentialHint,
			credentialsUnavailable: settingsEn.credentialsUnavailable,
			asrProvider: settingsEn.asrProvider,
			ttsProvider: settingsEn.ttsProvider,
			doubao: settingsEn.doubao,
			providerHint: settingsEn.providerHint,
			rms: "RMS",
			milliseconds: "ms",
			title: "Conversación de voz",
			open: "Ajustes de voz",
			description: "Elige la voz del agente y cuándo el habla interrumpe su respuesta.",
			speaker: "Voz",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "Voz femenina clara y cálida",
			vivi: "Vivi 2.0",
			viviDescription: "Voz femenina alegre y expresiva",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "Voz masculina firme y relajada",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "Voz masculina clara y juvenil",
			customDescription: "Voz personalizada configurada por el servicio de voz",
			speechRate: "Velocidad del habla",
			volume: "Volumen de reproducción",
			volumeHint: "Se guarda solo en este cliente. No cambia el volumen del sistema.",
			example: "Texto de prueba",
			exampleDefault: "¡Hola! Estoy listo para ayudarte. Exploremos juntos tu próxima idea.",
			preview: "Probar voz",
			stop: "Detener prueba",
			previewing: "Reproduciendo prueba…",
			previewHint: "La prueba usa estos ajustes sin guardar. Durante una llamada, el micrófono y las respuestas de voz se pausan hasta que termine.",
			more: "Más opciones",
			pitch: "Tono",
			style: "Expresión",
			natural: "Natural",
			gentle: "Suave",
			lively: "Animada",
			detection: "Detección del habla",
			threshold: "Sensibilidad de interrupción",
			thresholdHint: "Una sensibilidad menor requiere hablar más fuerte. El umbral RMS también determina cuándo comienza la grabación.",
			lower: "Menor",
			higher: "Mayor",
			minSpeech: "Habla continua antes de activarse",
			minSpeechHint: "Se ignoran los sonidos más cortos. Este tiempo se aplica tanto a la interrupción como a la grabación automática.",
			defaults: "Restaurar valores predeterminados",
			cancel: "Cancelar",
			apply: "Aplicar",
			applying: "Aplicando…",
			close: "Cerrar ajustes de voz",
			loading: "Cargando ajustes de voz…",
			loadError: "No se pudieron cargar los ajustes de voz. Cierra y vuelve a abrir para reintentar.",
			previewError: "La prueba falló. Comprueba el servicio de voz y la salida de audio y vuelve a intentarlo.",
			saveError: "No se guardaron los ajustes. Vuelve a abrir el panel para cargar los valores actuales y reintentar.",
			readonly: "Las preferencias de voz son de solo lectura en este perfil.",
			changed: "Los cambios se aplican a la siguiente frase hablada."
		};
		/** French voice preferences and preview controls. */
		const settingsFr = {
			doubaoCredentials: settingsEn.doubaoCredentials,
			apiKey: settingsEn.apiKey,
			appId: settingsEn.appId,
			accessToken: settingsEn.accessToken,
			configured: settingsEn.configured,
			notConfigured: settingsEn.notConfigured,
			keepCredential: settingsEn.keepCredential,
			enterCredential: settingsEn.enterCredential,
			credentialHint: settingsEn.credentialHint,
			credentialsUnavailable: settingsEn.credentialsUnavailable,
			asrProvider: settingsEn.asrProvider,
			ttsProvider: settingsEn.ttsProvider,
			doubao: settingsEn.doubao,
			providerHint: settingsEn.providerHint,
			rms: "RMS",
			milliseconds: "ms",
			title: "Conversation vocale",
			open: "Paramètres vocaux",
			description: "Choisissez la voix de l’agent et les conditions d’interruption par la parole.",
			speaker: "Voix",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "Voix féminine claire et chaleureuse",
			vivi: "Vivi 2.0",
			viviDescription: "Voix féminine vive et expressive",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "Voix masculine posée et détendue",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "Voix masculine claire et jeune",
			customDescription: "Voix personnalisée configurée par le service vocal",
			speechRate: "Débit de parole",
			volume: "Volume de lecture",
			volumeHint: "Enregistré dans ce client uniquement. Le volume du système reste inchangé.",
			example: "Texte d’essai",
			exampleDefault: "Bonjour ! Je suis prêt à vous aider. Explorons ensemble votre prochaine idée.",
			preview: "Écouter la voix",
			stop: "Arrêter l’essai",
			previewing: "Lecture de l’essai…",
			previewHint: "L’essai utilise ces réglages non enregistrés. Pendant un appel, le microphone et les réponses vocales sont suspendus jusqu’à la fin de l’essai.",
			more: "Plus d’options",
			pitch: "Hauteur",
			style: "Expression",
			natural: "Naturelle",
			gentle: "Douce",
			lively: "Enjouée",
			detection: "Détection de la parole",
			threshold: "Sensibilité d’interruption",
			thresholdHint: "Une sensibilité plus faible exige de parler plus fort. Le seuil RMS détermine aussi le début de l’enregistrement.",
			lower: "Faible",
			higher: "Élevée",
			minSpeech: "Parole continue avant déclenchement",
			minSpeechHint: "Les sons plus courts sont ignorés. Ce délai s’applique à l’interruption et à l’enregistrement automatique.",
			defaults: "Rétablir les valeurs par défaut",
			cancel: "Annuler",
			apply: "Appliquer",
			applying: "Application…",
			close: "Fermer les paramètres vocaux",
			loading: "Chargement des paramètres vocaux…",
			loadError: "Impossible de charger les paramètres vocaux. Fermez puis rouvrez le panneau pour réessayer.",
			previewError: "L’essai a échoué. Vérifiez le service vocal et la sortie audio, puis réessayez.",
			saveError: "Les paramètres n’ont pas été enregistrés. Rouvrez le panneau pour charger les valeurs actuelles et réessayez.",
			readonly: "Les préférences vocales sont en lecture seule dans ce profil.",
			changed: "Les modifications s’appliquent à la prochaine phrase prononcée."
		};
		/** German voice preferences and preview controls. */
		const settingsDe = {
			doubaoCredentials: settingsEn.doubaoCredentials,
			apiKey: settingsEn.apiKey,
			appId: settingsEn.appId,
			accessToken: settingsEn.accessToken,
			configured: settingsEn.configured,
			notConfigured: settingsEn.notConfigured,
			keepCredential: settingsEn.keepCredential,
			enterCredential: settingsEn.enterCredential,
			credentialHint: settingsEn.credentialHint,
			credentialsUnavailable: settingsEn.credentialsUnavailable,
			asrProvider: settingsEn.asrProvider,
			ttsProvider: settingsEn.ttsProvider,
			doubao: settingsEn.doubao,
			providerHint: settingsEn.providerHint,
			rms: "RMS",
			milliseconds: "ms",
			title: "Sprachgespräch",
			open: "Spracheinstellungen",
			description: "Wählen Sie die Stimme des Agenten und wann Sprache seine Antwort unterbricht.",
			speaker: "Stimme",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "Klare, warme weibliche Stimme",
			vivi: "Vivi 2.0",
			viviDescription: "Helle, ausdrucksstarke weibliche Stimme",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "Ruhige, entspannte männliche Stimme",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "Klare, jugendliche männliche Stimme",
			customDescription: "Benutzerdefinierte Stimme des Sprachdienstes",
			speechRate: "Sprechgeschwindigkeit",
			volume: "Wiedergabelautstärke",
			volumeHint: "Wird nur in diesem Client gespeichert. Die Systemlautstärke bleibt unverändert.",
			example: "Vorschautext",
			exampleDefault: "Hallo! Ich bin bereit zu helfen. Lassen Sie uns Ihre nächste Idee gemeinsam erkunden.",
			preview: "Stimme anhören",
			stop: "Vorschau stoppen",
			previewing: "Vorschau wird abgespielt…",
			previewHint: "Die Vorschau verwendet diese ungespeicherten Einstellungen. Während eines Anrufs pausieren Mikrofon und automatische Sprachausgabe bis zum Ende der Vorschau.",
			more: "Weitere Optionen",
			pitch: "Tonhöhe",
			style: "Sprechweise",
			natural: "Natürlich",
			gentle: "Sanft",
			lively: "Lebhaft",
			detection: "Spracherkennung",
			threshold: "Unterbrechungsempfindlichkeit",
			thresholdHint: "Bei geringerer Empfindlichkeit müssen Sie lauter sprechen. Der RMS-Schwellenwert bestimmt auch den Aufnahmebeginn.",
			lower: "Niedriger",
			higher: "Höher",
			minSpeech: "Durchgehende Sprache vor Auslösung",
			minSpeechHint: "Kürzere Geräusche werden ignoriert. Diese Verzögerung gilt für Unterbrechung und automatische Aufnahme.",
			defaults: "Standardwerte wiederherstellen",
			cancel: "Abbrechen",
			apply: "Anwenden",
			applying: "Wird angewendet…",
			close: "Spracheinstellungen schließen",
			loading: "Spracheinstellungen werden geladen…",
			loadError: "Spracheinstellungen konnten nicht geladen werden. Schließen und öffnen Sie das Fenster erneut.",
			previewError: "Die Vorschau ist fehlgeschlagen. Prüfen Sie Sprachdienst und Audioausgabe und versuchen Sie es erneut.",
			saveError: "Die Einstellungen wurden nicht gespeichert. Öffnen Sie das Fenster erneut, um die aktuellen Werte zu laden und es erneut zu versuchen.",
			readonly: "Die Spracheinstellungen sind in diesem Profil schreibgeschützt.",
			changed: "Änderungen gelten ab dem nächsten gesprochenen Satz."
		};
		/** Russian voice preferences and preview controls. */
		const settingsRu = {
			doubaoCredentials: settingsEn.doubaoCredentials,
			apiKey: settingsEn.apiKey,
			appId: settingsEn.appId,
			accessToken: settingsEn.accessToken,
			configured: settingsEn.configured,
			notConfigured: settingsEn.notConfigured,
			keepCredential: settingsEn.keepCredential,
			enterCredential: settingsEn.enterCredential,
			credentialHint: settingsEn.credentialHint,
			credentialsUnavailable: settingsEn.credentialsUnavailable,
			asrProvider: settingsEn.asrProvider,
			ttsProvider: settingsEn.ttsProvider,
			doubao: settingsEn.doubao,
			providerHint: settingsEn.providerHint,
			rms: "RMS",
			milliseconds: "мс",
			title: "Голосовой разговор",
			open: "Настройки голоса",
			description: "Выберите голос агента и условия прерывания ответа речью.",
			speaker: "Голос",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "Чёткий и тёплый женский голос",
			vivi: "Vivi 2.0",
			viviDescription: "Яркий и выразительный женский голос",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "Спокойный и расслабленный мужской голос",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "Чёткий и молодой мужской голос",
			customDescription: "Пользовательский голос, настроенный в речевом сервисе",
			speechRate: "Скорость речи",
			volume: "Громкость воспроизведения",
			volumeHint: "Сохраняется только в этом клиенте. Системная громкость не меняется.",
			example: "Текст для прослушивания",
			exampleDefault: "Здравствуйте! Я готов помочь. Давайте вместе рассмотрим вашу следующую идею.",
			preview: "Прослушать голос",
			stop: "Остановить прослушивание",
			previewing: "Прослушивание…",
			previewHint: "Прослушивание использует несохранённые настройки. Во время звонка микрофон и автоматическое озвучивание приостанавливаются до его завершения.",
			more: "Дополнительные параметры",
			pitch: "Высота голоса",
			style: "Манера речи",
			natural: "Естественная",
			gentle: "Мягкая",
			lively: "Оживлённая",
			detection: "Обнаружение речи",
			threshold: "Чувствительность прерывания",
			thresholdHint: "При меньшей чувствительности нужно говорить громче. Порог RMS также определяет начало записи.",
			lower: "Ниже",
			higher: "Выше",
			minSpeech: "Непрерывная речь до срабатывания",
			minSpeechHint: "Более короткие звуки игнорируются. Эта задержка действует и для прерывания, и для автоматической записи.",
			defaults: "Восстановить значения по умолчанию",
			cancel: "Отмена",
			apply: "Применить",
			applying: "Применение…",
			close: "Закрыть настройки голоса",
			loading: "Загрузка настроек голоса…",
			loadError: "Не удалось загрузить настройки голоса. Закройте и снова откройте панель.",
			previewError: "Не удалось воспроизвести пример. Проверьте речевой сервис и устройство вывода и повторите попытку.",
			saveError: "Настройки не сохранены. Снова откройте панель, чтобы загрузить текущие значения и повторить попытку.",
			readonly: "В этом профиле настройки голоса доступны только для чтения.",
			changed: "Изменения действуют со следующей озвучиваемой фразы."
		};
		/** Portuguese voice preferences and preview controls. */
		const settingsPt = {
			doubaoCredentials: settingsEn.doubaoCredentials,
			apiKey: settingsEn.apiKey,
			appId: settingsEn.appId,
			accessToken: settingsEn.accessToken,
			configured: settingsEn.configured,
			notConfigured: settingsEn.notConfigured,
			keepCredential: settingsEn.keepCredential,
			enterCredential: settingsEn.enterCredential,
			credentialHint: settingsEn.credentialHint,
			credentialsUnavailable: settingsEn.credentialsUnavailable,
			asrProvider: settingsEn.asrProvider,
			ttsProvider: settingsEn.ttsProvider,
			doubao: settingsEn.doubao,
			providerHint: settingsEn.providerHint,
			rms: "RMS",
			milliseconds: "ms",
			title: "Conversa por voz",
			open: "Configurações de voz",
			description: "Escolha a voz do agente e quando a fala interrompe a resposta.",
			speaker: "Voz",
			xiaohe: "Xiaohe 2.0",
			xiaoheDescription: "Voz feminina clara e acolhedora",
			vivi: "Vivi 2.0",
			viviDescription: "Voz feminina alegre e expressiva",
			yunzhou: "Yunzhou 2.0",
			yunzhouDescription: "Voz masculina firme e relaxada",
			xiaotian: "Xiaotian 2.0",
			xiaotianDescription: "Voz masculina clara e jovem",
			customDescription: "Voz personalizada configurada no serviço de voz",
			speechRate: "Velocidade da fala",
			volume: "Volume de reprodução",
			volumeHint: "Salvo apenas neste cliente. Não altera o volume do sistema.",
			example: "Texto de teste",
			exampleDefault: "Olá! Estou pronto para ajudar. Vamos explorar sua próxima ideia juntos.",
			preview: "Testar voz",
			stop: "Parar teste",
			previewing: "Reproduzindo teste…",
			previewHint: "O teste usa estas configurações ainda não salvas. Durante uma chamada, o microfone e as respostas de voz ficam pausados até o teste terminar.",
			more: "Mais opções",
			pitch: "Tom",
			style: "Expressão",
			natural: "Natural",
			gentle: "Suave",
			lively: "Animada",
			detection: "Detecção de fala",
			threshold: "Sensibilidade de interrupção",
			thresholdHint: "Uma sensibilidade menor exige falar mais alto. O limite RMS também controla o início da gravação.",
			lower: "Menor",
			higher: "Maior",
			minSpeech: "Fala contínua antes de acionar",
			minSpeechHint: "Sons mais curtos são ignorados. Esse tempo vale para a interrupção e a gravação automática.",
			defaults: "Restaurar padrões",
			cancel: "Cancelar",
			apply: "Aplicar",
			applying: "Aplicando…",
			close: "Fechar configurações de voz",
			loading: "Carregando configurações de voz…",
			loadError: "Não foi possível carregar as configurações de voz. Feche e abra novamente para tentar de novo.",
			previewError: "O teste falhou. Verifique o serviço de voz e a saída de áudio e tente novamente.",
			saveError: "As configurações não foram salvas. Abra o painel novamente para carregar os valores atuais e tentar de novo.",
			readonly: "As preferências de voz são somente leitura neste perfil.",
			changed: "As alterações valem a partir da próxima frase falada."
		};
		// \0dsh-voice-css:src/client/VoiceSettings.module.css.mjs
		const css$1 = ".uezDFq_groupTitle{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px}.uezDFq_hint{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:0;font-size:12px;line-height:18px}.uezDFq_fields{flex-direction:column;gap:22px;display:flex}.uezDFq_field{min-width:0;color:var(--dsw-alias-label-primary);flex-direction:column;gap:8px;font-size:13px;line-height:20px;display:flex}.uezDFq_fieldTitle,.uezDFq_ends{justify-content:space-between;align-items:center;gap:12px;display:flex}.uezDFq_fieldTitle output,.uezDFq_ends{color:var(--dsw-alias-label-secondary);flex:none;font-size:12px}.uezDFq_field input[type=range]{width:100%;accent-color:var(--dsw-alias-label-primary);margin:0}.uezDFq_field select,.uezDFq_field textarea,.uezDFq_field input[type=password]{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);width:100%;min-width:0;color:inherit;font:inherit;padding:8px 10px}.uezDFq_field textarea{resize:vertical;min-height:64px}.uezDFq_preview,.uezDFq_detection,.uezDFq_moreFields{flex-direction:column;gap:14px;display:flex}.uezDFq_detection,.uezDFq_more{border-top:.5px solid var(--dsw-alias-border-l2);padding-top:18px}.uezDFq_more summary{color:var(--dsw-alias-label-primary);cursor:pointer;font-size:13px}.uezDFq_moreFields{padding-top:16px}.uezDFq_footer{box-sizing:border-box;justify-content:space-between;gap:12px;width:100%;display:flex}.uezDFq_footerActions{gap:8px;display:flex}.uezDFq_error{color:var(--dsw-alias-state-error-primary);margin:0;font-size:12px;line-height:18px}@media (width<=480px){.uezDFq_footer{gap:6px}.uezDFq_footerActions{gap:4px}}@media (pointer:coarse){.uezDFq_field select,.uezDFq_field textarea,.uezDFq_field input[type=password]{font-size:16px}}.uezDFq_page{flex-direction:column;gap:28px;width:100%;min-width:0;display:flex}.uezDFq_header{flex-direction:column;gap:8px;display:flex}.uezDFq_title{color:var(--dsw-alias-label-primary);margin:0;font-size:18px;font-weight:500}.uezDFq_page .uezDFq_footer{border-top:.5px solid var(--dsw-alias-border-l2);padding-top:20px}";
		const tagId$1 = "@deepseek-ai/dsh-client-ui-voice-conversation/src/client/VoiceSettings.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId$1) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@deepseek-ai/dsh-client-ui-voice-conversation";
			tag.dataset.pluginCss = tagId$1;
			tag.textContent = css$1;
			document.head.appendChild(tag);
		}
		var VoiceSettings_module_css_default = {
			"detection": "uezDFq_detection",
			"ends": "uezDFq_ends",
			"error": "uezDFq_error",
			"field": "uezDFq_field",
			"fieldTitle": "uezDFq_fieldTitle",
			"fields": "uezDFq_fields",
			"footer": "uezDFq_footer",
			"footerActions": "uezDFq_footerActions",
			"groupTitle": "uezDFq_groupTitle",
			"header": "uezDFq_header",
			"hint": "uezDFq_hint",
			"more": "uezDFq_more",
			"moreFields": "uezDFq_moreFields",
			"page": "uezDFq_page",
			"preview": "uezDFq_preview",
			"title": "uezDFq_title"
		};
		// src/client/VoiceSettings.tsx
		const VOICE_KEYS = {
			zh_female_xiaohe_uranus_bigtts: "xiaohe",
			zh_female_vv_uranus_bigtts: "vivi",
			zh_male_m191_uranus_bigtts: "yunzhou",
			zh_male_taocheng_uranus_bigtts: "xiaotian"
		};
		function voiceName(voice, t) {
			const key = VOICE_KEYS[voice.speaker];
			return key ? t(key) : voice.name;
		}
		/** Render voice preferences directly in the settings section; leaving stops previews. */
		function VoiceSettingsPage(props) {
			const { t, close, edit } = props;
			const descriptionId = (0, react.useId)();
			const state = props.useVoiceSettings((value) => value), draft = state.draft, catalog = state.catalog;
			(0, react.useEffect)(() => {
				if (!state.open) props.open(t("exampleDefault"));
			}, [
				state.open,
				props.open,
				t
			]);
			(0, react.useEffect)(() => close, [close]);
			const voice = catalog?.voices.find((option) => option.speaker === draft?.speaker);
			const key = voice && VOICE_KEYS[voice.speaker];
			const disabled = state.busy || !state.writable;
			const actions = /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
				className: VoiceSettings_module_css_default.footer,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					disabled: disabled || !draft,
					onClick: props.defaults,
					children: t("defaults")
				}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
					className: VoiceSettings_module_css_default.footerActions,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						disabled: state.busy,
						onClick: close,
						children: t("cancel")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary",
						disabled: disabled || !draft,
						onClick: () => {
							props.apply();
						},
						children: t(state.busy ? "applying" : "apply")
					})]
				})]
			});
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: VoiceSettings_module_css_default.page,
				"data-voice-settings-page": true,
				children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
						className: VoiceSettings_module_css_default.header,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
							className: VoiceSettings_module_css_default.title,
							children: t("title")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: VoiceSettings_module_css_default.hint,
							children: t("description")
						})]
					}),
					!draft || !catalog ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: VoiceSettings_module_css_default.hint,
						role: state.failure ? "alert" : "status",
						children: t(state.failure ?? "loading")
					}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: VoiceSettings_module_css_default.fields,
						"data-voice-settings": true,
						children: [
							["asrProvider", "ttsProvider"].map((field) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: VoiceSettings_module_css_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t(field) }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									"aria-label": t(field),
									value: draft[field] ?? "deepseek",
									disabled: disabled || state.preview,
									onChange: (event) => {
										if (event.target.value === "deepseek" || event.target.value === "doubao") edit(field, event.target.value);
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "deepseek",
										children: "DeepSeek"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "doubao",
										children: t("doubao")
									})]
								})]
							}, field)),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: VoiceSettings_module_css_default.hint,
								children: t("providerHint")
							}),
							(draft.asrProvider === "doubao" || draft.ttsProvider === "doubao") && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: VoiceSettings_module_css_default.detection,
								"aria-label": t("doubaoCredentials"),
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: VoiceSettings_module_css_default.groupTitle,
										children: t("doubaoCredentials")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: VoiceSettings_module_css_default.hint,
										children: t("credentialHint")
									}),
									state.credentials ? [
										"apiKey",
										"appId",
										"accessToken"
									].map((field) => /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: VoiceSettings_module_css_default.field,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", { children: [
											t(field),
											" · ",
											t(state.credentials[field].configured ? "configured" : "notConfigured")
										] }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											type: "password",
											"aria-label": t(field),
											autoComplete: "new-password",
											spellCheck: false,
											placeholder: t(state.credentials[field].configured ? "keepCredential" : "enterCredential"),
											value: state.credentialDraft?.[field] ?? "",
											disabled: disabled || !state.credentials[field].writable,
											onChange: (event) => props.credential?.(field, event.target.value)
										})]
									}, field)) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: VoiceSettings_module_css_default.hint,
										children: t("credentialsUnavailable")
									})
								]
							}),
							draft.ttsProvider !== "doubao" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: VoiceSettings_module_css_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("speaker") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("select", {
									"aria-label": t("speaker"),
									value: draft.deepseekSpeaker ?? "stella",
									disabled,
									onChange: (event) => {
										if (event.target.value === "stella" || event.target.value === "tide") edit("deepseekSpeaker", event.target.value);
									},
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "stella",
										children: "Stella"
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
										value: "tide",
										children: "Tide"
									})]
								})]
							}),
							draft.ttsProvider === "doubao" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: VoiceSettings_module_css_default.field,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("speaker") }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
										"aria-label": t("speaker"),
										"aria-describedby": descriptionId,
										value: draft.speaker,
										disabled,
										onChange: (event) => {
											edit("speaker", event.target.value);
										},
										children: catalog.voices.map((option) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
											value: option.speaker,
											children: voiceName(option, t)
										}, option.speaker))
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										id: descriptionId,
										className: VoiceSettings_module_css_default.hint,
										children: key ? t(`${key}Description`) : t("customDescription")
									})
								]
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: VoiceSettings_module_css_default.field,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
									className: VoiceSettings_module_css_default.fieldTitle,
									children: [t("speechRate"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("output", { children: [
										draft.speechRate > 0 ? "+" : "",
										draft.speechRate,
										"%"
									] })]
								}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
									"aria-label": t("speechRate"),
									type: "range",
									min: -50,
									max: 100,
									step: 5,
									value: draft.speechRate,
									disabled,
									onChange: (event) => {
										edit("speechRate", Number(event.target.value));
									}
								})]
							})] }),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
								className: VoiceSettings_module_css_default.field,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
										className: VoiceSettings_module_css_default.fieldTitle,
										children: [t("volume"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("output", { children: [Math.round(draft.volume * 100), "%"] })]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
										"aria-label": t("volume"),
										type: "range",
										min: 0,
										max: 100,
										step: 5,
										value: Math.round(draft.volume * 100),
										disabled: state.busy,
										onChange: (event) => {
											edit("volume", Number(event.target.value) / 100);
										}
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
										className: VoiceSettings_module_css_default.hint,
										children: t("volumeHint")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
								className: VoiceSettings_module_css_default.preview,
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: VoiceSettings_module_css_default.field,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("example") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
											"aria-label": t("example"),
											rows: 2,
											maxLength: catalog.maxTextLength,
											value: state.example,
											disabled: state.busy,
											onChange: (event) => {
												props.example(event.target.value);
											}
										})]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", { children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
										variant: "outline",
										disabled: state.busy || !state.example.trim() || draft.ttsProvider !== catalog.ttsProvider,
										onClick: () => {
											if (state.preview) props.stop();
											else props.play();
										},
										children: t(state.preview ? "stop" : "preview")
									}) }),
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
										className: VoiceSettings_module_css_default.hint,
										children: t("previewHint")
									})
								]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
								className: VoiceSettings_module_css_default.detection,
								"aria-label": t("detection"),
								children: [
									/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
										className: VoiceSettings_module_css_default.groupTitle,
										children: t("detection")
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: VoiceSettings_module_css_default.field,
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: VoiceSettings_module_css_default.fieldTitle,
												children: [t("threshold"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("output", { children: [
													t("rms"),
													" ",
													draft.threshold.toFixed(3)
												] })]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												"aria-label": t("threshold"),
												type: "range",
												min: 0,
												max: 100,
												step: 1,
												value: Math.round(-Math.log10(draft.threshold) * 100 / 3),
												disabled,
												onChange: (event) => {
													edit("threshold", 10 ** (-Number(event.target.value) * 3 / 100));
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: VoiceSettings_module_css_default.ends,
												children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("lower") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("higher") })]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: VoiceSettings_module_css_default.hint,
												children: t("thresholdHint")
											})
										]
									}),
									/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: VoiceSettings_module_css_default.field,
										children: [
											/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
												className: VoiceSettings_module_css_default.fieldTitle,
												children: [t("minSpeech"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("output", { children: [
													draft.minSpeechMs,
													" ",
													t("milliseconds")
												] })]
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
												"aria-label": t("minSpeech"),
												type: "range",
												min: 0,
												max: Math.min(1e3, catalog.maxUtteranceMs),
												step: 50,
												value: draft.minSpeechMs,
												disabled,
												onChange: (event) => {
													edit("minSpeechMs", Number(event.target.value));
												}
											}),
											/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
												className: VoiceSettings_module_css_default.hint,
												children: t("minSpeechHint")
											})
										]
									})
								]
							}),
							draft.ttsProvider === "doubao" && /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
								className: VoiceSettings_module_css_default.more,
								children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", { children: t("more") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
									className: VoiceSettings_module_css_default.moreFields,
									children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: VoiceSettings_module_css_default.field,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("span", {
											className: VoiceSettings_module_css_default.fieldTitle,
											children: [t("pitch"), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("output", { children: [draft.pitch > 0 ? "+" : "", draft.pitch] })]
										}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
											"aria-label": t("pitch"),
											type: "range",
											min: -12,
											max: 12,
											step: 1,
											value: draft.pitch,
											disabled,
											onChange: (event) => {
												edit("pitch", Number(event.target.value));
											}
										})]
									}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
										className: VoiceSettings_module_css_default.field,
										children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", { children: t("style") }), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("select", {
											value: draft.style,
											disabled,
											onChange: (event) => {
												const style = voice?.styles.find((option) => option === event.target.value);
												if (style) edit("style", style);
											},
											children: (voice?.styles ?? ["natural"]).map((style) => /* @__PURE__ */ (0, react_jsx_runtime.jsx)("option", {
												value: style,
												children: t(style)
											}, style))
										})]
									})]
								})]
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: VoiceSettings_module_css_default.hint,
								children: t(state.writable ? "changed" : "readonly")
							}),
							state.failure && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								role: "alert",
								className: VoiceSettings_module_css_default.error,
								children: t(state.failure)
							})
						]
					}),
					actions
				]
			});
		}
		// src/client/mount.ts
		/** Dependencies used when mounting the generated namespace and call UI. */
		const inject = [
			"remote",
			"slots",
			"locale",
			"sessions",
			"configForms",
			"settingsSchema"
		];
		function registerUi(ctx) {
			ctx.effect(() => ctx.locale.register(NS, {
				en,
				zh,
				ja,
				es,
				fr,
				de,
				ru,
				pt
			}));
			const calls = /* @__PURE__ */ new Map();
			const volume = createVoiceVolume();
			const settings = new VoiceSettingsController({
				remote: ctx.remote.voiceSpeech,
				credentials: {
					describe: async (refs) => {
						const response = await ctx.remote.credentials.describe(refs);
						if (!response.ok) throw new Error("Credential status unavailable");
						return response.value;
					},
					set: async (ref, value) => {
						if (!(await ctx.remote.credentials.set(ref, value)).ok) throw new Error("Credential could not be saved");
					}
				},
				form: (namespace) => ctx.configForms.get(namespace),
				ensure: () => ctx.configForms.describe().ensure(),
				inherited: (namespace, base) => {
					const view = ctx.configForms.describe().getSnapshot().view?.namespaces.find((item) => item.ns === namespace);
					if (!view) throw new Error("Voice settings are unavailable");
					return ctx.settingsSchema.rehydrate(view.schema)(base);
				},
				volume,
				audio: (gain) => new BrowserCallAudio(gain),
				pauseCalls: async () => {
					const resumes = await Promise.allSettled([...calls.values()].map((call) => call.pauseForPreview()));
					const resume = async () => {
						if ((await Promise.allSettled(resumes.flatMap((result) => result.status === "fulfilled" ? [result.value()] : []))).some((result) => result.status === "rejected")) throw new Error("Voice call could not resume");
					};
					if (resumes.some((result) => result.status === "rejected")) {
						await resume();
						throw new Error("Voice call could not pause");
					}
					return resume;
				}
			});
			const settingsActions = {
				hooks: { voiceSettings: settings.state },
				open: (example) => {
					settings.open(example);
				},
				close: () => {
					settings.close();
				},
				edit: (key, value) => {
					settings.edit(key, value);
				},
				credential: (key, value) => {
					settings.editCredential(key, value);
				},
				example: (text) => {
					settings.example(text);
				},
				play: () => {
					settings.play();
				},
				stop: () => settings.stop(),
				defaults: () => {
					settings.defaults();
				},
				apply: () => settings.apply()
			};
			ctx.effect(() => ctx.locale.register(SETTINGS_NS, {
				en: settingsEn,
				zh: settingsZh,
				ja: settingsJa,
				es: settingsEs,
				fr: settingsFr,
				de: settingsDe,
				ru: settingsRu,
				pt: settingsPt
			}));
			const settingsT = ctx.locale.bind(SETTINGS_NS);
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "voice-conversation",
				order: 16,
				label: () => settingsT("title"),
				locale: SETTINGS_NS,
				inject: () => settingsActions
			}, VoiceSettingsPage));
			const state = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)(/* @__PURE__ */ new Map());
			const closing = /* @__PURE__ */ new Set();
			let disposed = false;
			const publish = (id, next) => {
				state.set(new Map(state.getSnapshot()).set(id, next));
			};
			const end = (id) => {
				const call = calls.get(id);
				if (!call) return;
				const task = call.dispose().catch(() => {
					publish(id, {
						phase: "error",
						failure: "microphone"
					});
				});
				closing.add(task);
				task.finally(() => {
					closing.delete(task);
				});
			};
			const actions = {
				hooks: { voiceCalls: state },
				hangup: end,
				start: (id) => {
					if (disposed || calls.has(id)) return;
					const reference = ctx.sessions.retain(id, { source: "voiceConversation" });
					const audio = new BrowserCallAudio(() => volume.getSnapshot().volume, (level) => publishVoiceLevel(id, level));
					const call = new VoiceCall(reference.binding, ctx.remote.voiceSpeech, ctx.remote.personalAgent, audio, (next) => {
						publish(id, next);
					}, () => {
						if (calls.get(id) === call) calls.delete(id);
						reference.release();
					}, reference.ready, (initial) => settings.detection(initial));
					calls.set(id, call);
					call.setBackgrounded(document.hidden);
					call.start();
				}
			};
			const synchronizeVisibility = () => {
				const hidden = document.hidden;
				Promise.allSettled([...calls.values()].map((call) => call.setBackgrounded(hidden)));
			};
			document.addEventListener("visibilitychange", synchronizeVisibility);
			ctx.effect(() => async () => {
				disposed = true;
				document.removeEventListener("visibilitychange", synchronizeVisibility);
				await Promise.allSettled([settings.dispose(), ...[...calls.values()].map((call) => call.dispose())]);
				await Promise.allSettled([...closing]);
			});
			// Patched by dsh-voice-global: this package mounts the speech and
			// agent Remotes that the whole voice stack needs, but its own call
			// UI targets the same single-value seat as the global plugin's
			// composer panel. Keep the mount, drop the seat.
			void VoiceConversation;
		}
		/**
		* Mount optional Remote and UI.
		* @param ctx - Client owner.
		* @param contribution - generated speech definitions.
		* @returns joined disposer.
		*/
		async function mountVoiceConversation(ctx, contribution) {
			const remote = await ctx.remote.$mount(contribution);
			const ui = ctx.inject([
				"remote",
				"remote.voiceSpeech",
				"remote.personalAgent",
				"remote.credentials",
				"slots",
				"locale",
				"sessions",
				"configForms",
				"settingsSchema"
			], registerUi);
			try {
				await ui;
			} catch (error) {
				await ui.dispose();
				await remote();
				throw error;
			}
			return async () => {
				await ui.dispose();
				await remote();
			};
		}
		// ../personal-agent/lib/typert.remote-client.js
		let _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema$value;
		const _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0$schema$value ??= zod.z.string();
		let _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema$value;
		const _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema$value ??= zod.z.object({ "active": zod.z.literal(true) });
		let _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema$value;
		const _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_catalog_result$schema$value ??= zod.z.object({
			"defaultCallPrompt": zod.z.string().optional().describe("Built-in call guidance; absent on older Hosts."),
			"settingsNamespace": zod.z.string().optional().describe("Omitted when the service was mounted without a Loader entry."),
			"basePrompt": zod.z.string().describe("Persona text used for ordinary conversation and task execution."),
			"callPrompt": zod.z.string().describe("Additional response guidance while the Session has a connected voice call.")
		});
		let _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema$value;
		const _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema = () => _deepseek_ai_dsh_personal_agent_personalAgent_call_parameter_0_strict$schema$value ??= zod.z.string();
		const TYPERT_REMOTE = createTypertRemoteInfo({
			package: "@deepseek-ai/dsh-personal-agent",
			methods: {
				"personalAgent/call": {
					service: "personalAgent",
					description: "Hold voice context until the caller disconnects, the Session closes, or this service unloads.",
					mode: "stream",
					invocation: { kind: "direct" },
					parameters: [{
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
					}],
					cancellation: { parameter: "signal" },
					result: {
						mode: "strict",
						typeSymbol: "@deepseek-ai/dsh-personal-agent/types#PersonalAgentCallState",
						create: _deepseek_ai_dsh_personal_agent_personalAgent_call_result$schema,
						description: "one acknowledgement after registration; closing the stream withdraws only its own call.",
						jsonSchema: {
							"type": "object",
							"properties": { "active": {
								"type": "boolean",
								"const": true
							} },
							"required": ["active"],
							"additionalProperties": true
						}
					},
					sourceLocation: {
						"file": "packages/experimental/personal-agent/src/index.ts",
						"line": 92,
						"column": 10
					}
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
						jsonSchema: {
							"type": "object",
							"properties": {
								"defaultCallPrompt": {
									"type": "string",
									"description": "Built-in call guidance; absent on older Hosts."
								},
								"settingsNamespace": {
									"type": "string",
									"description": "Omitted when the service was mounted without a Loader entry."
								},
								"basePrompt": {
									"type": "string",
									"description": "Persona text used for ordinary conversation and task execution."
								},
								"callPrompt": {
									"type": "string",
									"description": "Additional response guidance while the Session has a connected voice call."
								}
							},
							"required": ["basePrompt", "callPrompt"],
							"additionalProperties": true
						}
					},
					sourceLocation: {
						"file": "packages/experimental/personal-agent/src/index.ts",
						"line": 79,
						"column": 3
					}
				}
			}
		}, zod.z);
		// src/client/personal-settings-controller.ts
		/** Revision-fenced drafts for the personal Agent's ordinary and call instructions. */
		function preferences(values) {
			return {
				basePrompt: values.basePrompt,
				callPrompt: values.callPrompt
			};
		}
		function equal(left, right) {
			return left.basePrompt === right.basePrompt && left.callPrompt === right.callPrompt;
		}
		/** One page editor retains conflicting drafts until Cancel explicitly reloads saved rules. */
		var PersonalSettingsController = class {
			dependencies;
			/** Read-only previews use saved rules, never unsaved draft text. */
			state = (0, _deepseek_ai_dsh_client_store.createSnapshotStore)({
				open: false,
				busy: false,
				writable: false,
				dirty: false
			});
			lifetime = new AbortController();
			panel = new AbortController();
			form;
			unsubscribe = () => {};
			revision;
			saving;
			tasks = /* @__PURE__ */ new Set();
			constructor(dependencies) {
				this.dependencies = dependencies;
			}
			/** Open a fresh draft after any previous admitted save settles. */
			open() {
				if (this.lifetime.signal.aborted || this.state.getSnapshot().open) return;
				this.panel = new AbortController();
				const signal = AbortSignal.any([this.panel.signal, this.lifetime.signal]);
				this.state.set({
					open: true,
					busy: false,
					writable: false,
					dirty: false
				});
				this.track((async () => {
					try {
						await this.untilAborted(this.saving ?? Promise.resolve(), signal);
						const result = await this.untilAborted(this.dependencies.catalog(signal), signal);
						if (!result.ok) throw result.error;
						await this.untilAborted(this.dependencies.ensure(), signal);
						if (signal.aborted) return;
						const catalog = result.value;
						this.form = catalog.settingsNamespace === void 0 ? void 0 : this.dependencies.form(catalog.settingsNamespace);
						const snapshot = this.form?.getSnapshot();
						const saved = preferences(snapshot?.value ?? catalog);
						this.revision = snapshot?.revision;
						this.state.set({
							open: true,
							saved,
							draft: { ...saved },
							defaultCallPrompt: catalog.defaultCallPrompt,
							busy: false,
							writable: snapshot?.status === "ready" && snapshot.writable,
							dirty: false
						});
						if (this.form) this.unsubscribe = this.form.subscribe(() => {
							this.acceptSaved();
						});
					} catch (_error) {
						if (!signal.aborted) this.state.update((state) => {
							state.failure = "loadError";
						});
					}
				})());
			}
			acceptSaved() {
				const snapshot = this.form?.getSnapshot();
				if (!this.state.getSnapshot().open || this.lifetime.signal.aborted || !snapshot) return;
				this.state.update((state) => {
					state.writable = snapshot.status === "ready" && snapshot.writable;
					if (snapshot.value === void 0) return;
					state.saved = preferences(snapshot.value);
					if (!state.dirty) {
						state.draft = { ...state.saved };
						this.revision = snapshot.revision;
					} else if (snapshot.revision !== this.revision && !state.busy) state.failure = "conflict";
				});
			}
			/**
			* Stage one editable prompt without submitting a Host write.
			* @param field - ordinary or call-only prompt.
			* @param value - complete draft text, including line breaks.
			*/
			edit(field, value) {
				const current = this.state.getSnapshot();
				if (current.busy || !current.writable || !current.draft) return;
				this.state.update((state) => {
					state.draft = {
						...state.draft,
						[field]: value
					};
					state.dirty = state.saved === void 0 || !equal(state.draft, state.saved);
					if (state.failure !== "conflict") state.failure = void 0;
				});
			}
			/** Stage the built-in call instructions without changing saved rules or base instructions. */
			defaults() {
				const prompt = this.state.getSnapshot().defaultCallPrompt;
				if (prompt !== void 0) this.edit("callPrompt", prompt);
			}
			/** Discard local edits and reload the latest accepted rules without saving. */
			cancel() {
				if (this.state.getSnapshot().busy) return;
				const snapshot = this.form?.getSnapshot(), saved = snapshot?.value ?? this.state.getSnapshot().saved;
				if (!saved) return;
				this.revision = snapshot?.revision;
				this.state.update((state) => {
					state.saved = preferences(saved);
					state.draft = preferences(saved);
					state.dirty = false;
					state.failure = void 0;
				});
			}
			/**
			* Atomically save both prompt fields against the draft's original revision.
			* @returns after Host acceptance or a visible failure that retains the draft.
			*/
			apply() {
				if (this.saving) return this.saving;
				const current = this.state.getSnapshot(), form = this.form, draft = current.draft;
				if (!current.open || !form || !draft || !current.writable || !current.dirty || this.lifetime.signal.aborted) return Promise.resolve();
				const signal = this.panel.signal;
				this.state.update((state) => {
					state.busy = true;
					state.failure = void 0;
				});
				const saving = this.track((async () => {
					try {
						const accepted = await form.mutate([{
							op: "set",
							path: ["basePrompt"],
							value: draft.basePrompt
						}, {
							op: "set",
							path: ["callPrompt"],
							value: draft.callPrompt
						}], this.revision);
						if (signal.aborted || this.lifetime.signal.aborted) return;
						if (!accepted) {
							this.state.update((state) => {
								state.failure = form.getSnapshot().revision !== this.revision ? "conflict" : "saveError";
							});
							return;
						}
						const snapshot = form.getSnapshot();
						this.revision = snapshot.revision;
						const saved = preferences(snapshot.value ?? draft);
						this.state.update((state) => {
							state.saved = saved;
							state.draft = { ...saved };
							state.dirty = false;
						});
					} catch (_error) {
						if (!signal.aborted && !this.lifetime.signal.aborted) this.state.update((state) => {
							state.failure = "saveError";
						});
					} finally {
						this.saving = void 0;
						if (!signal.aborted && !this.lifetime.signal.aborted) this.state.update((state) => {
							state.busy = false;
						});
					}
				})());
				this.saving = saving;
				return saving;
			}
			/** Withdraw this page; admitted Host writes settle before the plugin is disposed. */
			close() {
				this.panel.abort();
				this.unsubscribe();
				this.unsubscribe = () => {};
				this.form = void 0;
				if (!this.lifetime.signal.aborted) this.state.set({
					open: false,
					busy: false,
					writable: false,
					dirty: false
				});
			}
			/**
			* Abort pending reads and join admitted writes.
			* @returns after all page-owned operations settle.
			*/
			async dispose() {
				this.close();
				this.lifetime.abort();
				await Promise.allSettled([...this.tasks]);
			}
			async untilAborted(task, signal) {
				signal.throwIfAborted();
				const abort = Promise.withResolvers();
				const cancel = () => {
					abort.reject(signal.reason);
				};
				signal.addEventListener("abort", cancel, { once: true });
				try {
					return await Promise.race([task, abort.promise]);
				} finally {
					signal.removeEventListener("abort", cancel);
				}
			}
			track(task) {
				this.tasks.add(task);
				task.finally(() => {
					this.tasks.delete(task);
				}).catch(() => {});
				return task;
			}
		};
		// src/client/personal-locales.ts
		/** Personal settings dictionary namespace. */
		const PERSONAL_NS = "voice-conversation.personal-agent";
		/** English personal Agent page copy and key source. */
		const personalEn = {
			title: "Voice call instructions",
			description: "Set how the model speaks during voice calls.",
			usage: "Start a voice call in any conversation. These rules apply only while the call is connected.",
			basePrompt: "Base instructions",
			baseHint: "Identity, communication style, and task handling. Active in both text and voice conversations.",
			callPrompt: "Call instructions",
			callHint: "Added during a voice call and removed after hanging up. Keep spoken answers brief and natural.",
			defaults: "Restore defaults",
			cancel: "Cancel",
			save: "Save",
			saving: "Saving…",
			timing: "Saved changes apply to the next model request. A response already in progress keeps its current instructions.",
			readonly: "Voice call instructions are read-only in this profile.",
			loading: "Loading instructions…",
			loadError: "Instructions could not be loaded. Leave this page and reopen it to retry.",
			saveError: "Instructions were not saved. Your draft is preserved; check the connection and retry.",
			conflict: "Saved instructions changed elsewhere. Your draft is preserved; choose Cancel to load the latest version before editing again.",
			preview: "View active rules",
			previewMode: "Conversation type",
			textMode: "Text",
			callMode: "Voice call",
			savedRules: "Saved rules",
			previewHint: "Shows saved custom instructions only. DSH tool instructions and live call status are added separately. Unsaved edits do not affect this preview."
		};
		/** Chinese personal Agent page copy. */
		const personalZh = {
			title: "通话提示词",
			description: "设置模型在语音通话期间的表达规则",
			usage: "在任意会话中开启语音通话；这些规则仅在通话期间生效",
			basePrompt: "基础提示词",
			baseHint: "定义身份、沟通习惯和任务处理方式，文字交流和语音通话时均生效",
			callPrompt: "通话补充规则",
			callHint: "通话时叠加，挂断后移除；可要求回答简短、自然口语表达",
			defaults: "恢复默认",
			cancel: "取消",
			save: "保存",
			saving: "正在保存…",
			timing: "保存后从下一次模型请求生效，已经生成中的回答沿用当前规则",
			readonly: "当前配置中的语音通话 提示词为只读",
			loading: "正在加载提示词…",
			loadError: "无法加载提示词，请离开此页后重新打开重试",
			saveError: "提示词未保存，草稿已保留；请检查连接后重试",
			conflict: "已保存的提示词被其他位置修改，草稿已保留；请先点「取消」加载最新版本后重新编辑",
			preview: "查看当前生效规则",
			previewMode: "交流方式",
			textMode: "文字交流",
			callMode: "语音通话",
			savedRules: "已保存规则",
			previewHint: "仅展示已保存的自定义提示词，DSH 工具指令和实时通话状态另行加入；未保存的草稿不影响此预览"
		};
		/** Japanese personal Agent page copy. */
		const personalJa = {
			title: "パーソナルエージェント",
			description: "エージェントの作業方針と通話中の話し方を設定します。",
			usage: "どの会話でも音声通話を開始できます。このルールは通話中だけ適用されます。",
			basePrompt: "基本指示",
			baseHint: "役割、話し方、作業方針。テキストと音声の両方で有効です。",
			callPrompt: "通話中の追加指示",
			callHint: "通話中に追加され、切断後に解除されます。短く自然な応答を指定できます。",
			defaults: "デフォルトに戻す",
			cancel: "キャンセル",
			save: "保存",
			saving: "保存中…",
			timing: "変更は次のモデル要求から適用されます。生成中の応答は現在の指示を使います。",
			readonly: "このプロファイルの指示は読み取り専用です。",
			loading: "指示を読み込み中…",
			loadError: "指示を読み込めませんでした。このページを離れてから開き直してください。",
			saveError: "保存できませんでした。下書きは保持されています。接続を確認して再試行してください。",
			conflict: "保存済みの指示が別の場所で変更されました。下書きは保持されています。キャンセルで最新版を読み込んでから編集してください。",
			preview: "有効なルールを表示",
			previewMode: "会話の種類",
			textMode: "テキスト",
			callMode: "音声通話",
			savedRules: "保存済みルール",
			previewHint: "保存済みのカスタム指示のみ表示します。DSHのツール指示と通話状態は別途追加されます。未保存の編集は反映されません。"
		};
		/** Spanish personal Agent page copy. */
		const personalEs = {
			title: "Agente personal",
			description: "Define cómo trabaja tu agente y cómo habla durante las llamadas.",
			usage: "Inicia una llamada en cualquier conversación. Estas reglas solo se aplican durante la llamada.",
			basePrompt: "Instrucciones base",
			baseHint: "Identidad, comunicación y gestión de tareas. Se aplican tanto al texto como a la voz.",
			callPrompt: "Instrucciones de llamada",
			callHint: "Se añaden durante la llamada y se retiran al colgar. Pide respuestas breves y naturales.",
			defaults: "Restaurar valores predeterminados",
			cancel: "Cancelar",
			save: "Guardar",
			saving: "Guardando…",
			timing: "Los cambios se aplican a la próxima solicitud al modelo. Una respuesta en curso conserva sus instrucciones.",
			readonly: "Las instrucciones son de solo lectura en este perfil.",
			loading: "Cargando instrucciones…",
			loadError: "No se pudieron cargar las instrucciones. Sal de esta página y vuelve a abrirla.",
			saveError: "No se guardaron las instrucciones. Se conserva el borrador; comprueba la conexión y reintenta.",
			conflict: "Las instrucciones guardadas cambiaron en otro lugar. Se conserva el borrador; pulsa Cancelar para cargar la última versión antes de editar.",
			preview: "Ver reglas activas",
			previewMode: "Tipo de conversación",
			textMode: "Texto",
			callMode: "Llamada de voz",
			savedRules: "Reglas guardadas",
			previewHint: "Solo muestra las instrucciones personalizadas guardadas. Las instrucciones de herramientas DSH y el estado de la llamada se añaden aparte. El borrador no afecta a esta vista."
		};
		/** French personal Agent page copy. */
		const personalFr = {
			title: "Agent personnel",
			description: "Définissez le travail de votre agent et sa façon de parler pendant les appels.",
			usage: "Démarrez un appel dans toute conversation. Ces règles s’appliquent uniquement pendant l’appel.",
			basePrompt: "Instructions de base",
			baseHint: "Identité, communication et gestion des tâches. Actives à l’écrit et à l’oral.",
			callPrompt: "Instructions d’appel",
			callHint: "Ajoutées pendant l’appel et retirées ensuite. Demandez des réponses brèves et naturelles.",
			defaults: "Rétablir les valeurs par défaut",
			cancel: "Annuler",
			save: "Enregistrer",
			saving: "Enregistrement…",
			timing: "Les changements s’appliquent à la prochaine requête au modèle. Une réponse en cours conserve ses instructions.",
			readonly: "Les instructions sont en lecture seule dans ce profil.",
			loading: "Chargement des instructions…",
			loadError: "Impossible de charger les instructions. Quittez cette page puis rouvrez-la.",
			saveError: "Les instructions n’ont pas été enregistrées. Le brouillon est conservé ; vérifiez la connexion et réessayez.",
			conflict: "Les instructions enregistrées ont changé ailleurs. Le brouillon est conservé ; choisissez Annuler pour charger la dernière version avant de modifier.",
			preview: "Voir les règles actives",
			previewMode: "Type de conversation",
			textMode: "Texte",
			callMode: "Appel vocal",
			savedRules: "Règles enregistrées",
			previewHint: "Affiche uniquement les instructions personnalisées enregistrées. Les instructions des outils DSH et l’état de l’appel sont ajoutés séparément. Le brouillon ne modifie pas cet aperçu."
		};
		/** German personal Agent page copy. */
		const personalDe = {
			title: "Persönlicher Agent",
			description: "Legen Sie Arbeitsweise und Sprechstil Ihres persönlichen Agenten fest.",
			usage: "Starten Sie einen Sprachanruf in einem beliebigen Gespräch. Diese Regeln gelten nur während des Anrufs.",
			basePrompt: "Grundlegende Anweisungen",
			baseHint: "Identität, Kommunikation und Aufgabenbearbeitung. Für Text und Sprache aktiv.",
			callPrompt: "Anweisungen für Anrufe",
			callHint: "Während des Anrufs hinzugefügt und danach entfernt. Für kurze, natürliche Antworten.",
			defaults: "Standard wiederherstellen",
			cancel: "Abbrechen",
			save: "Speichern",
			saving: "Wird gespeichert…",
			timing: "Änderungen gelten ab der nächsten Modellanfrage. Eine laufende Antwort behält ihre bisherigen Anweisungen.",
			readonly: "Die Anweisungen sind in diesem Profil schreibgeschützt.",
			loading: "Anweisungen werden geladen…",
			loadError: "Anweisungen konnten nicht geladen werden. Verlassen Sie die Seite und öffnen Sie sie erneut.",
			saveError: "Die Anweisungen wurden nicht gespeichert. Der Entwurf bleibt erhalten; prüfen Sie die Verbindung und versuchen Sie es erneut.",
			conflict: "Die gespeicherten Anweisungen wurden andernorts geändert. Der Entwurf bleibt erhalten; laden Sie mit Abbrechen die neueste Version vor der Bearbeitung.",
			preview: "Aktive Regeln anzeigen",
			previewMode: "Gesprächstyp",
			textMode: "Text",
			callMode: "Sprachanruf",
			savedRules: "Gespeicherte Regeln",
			previewHint: "Zeigt nur gespeicherte eigene Anweisungen. DSH-Werkzeuganweisungen und der Anrufstatus werden separat hinzugefügt. Ungespeicherte Änderungen erscheinen hier nicht."
		};
		/** Russian personal Agent page copy. */
		const personalRu = {
			title: "Личный агент",
			description: "Настройте работу агента и его речь во время звонков.",
			usage: "Выберите Voice call для нового разговора. Эти правила действуют только в этом режиме.",
			basePrompt: "Основные инструкции",
			baseHint: "Роль, стиль общения и работа с задачами. Действуют для текста и голоса.",
			callPrompt: "Инструкции для звонка",
			callHint: "Добавляются на время звонка и убираются после завершения. Задайте краткие естественные ответы.",
			defaults: "Восстановить по умолчанию",
			cancel: "Отмена",
			save: "Сохранить",
			saving: "Сохранение…",
			timing: "Изменения действуют со следующего запроса к модели. Текущий ответ использует прежние инструкции.",
			readonly: "В этом профиле инструкции доступны только для чтения.",
			loading: "Загрузка инструкций…",
			loadError: "Не удалось загрузить инструкции. Покиньте страницу и откройте её снова.",
			saveError: "Инструкции не сохранены. Черновик оставлен; проверьте соединение и повторите попытку.",
			conflict: "Сохранённые инструкции изменились в другом месте. Черновик оставлен; нажмите «Отмена», чтобы загрузить последнюю версию перед редактированием.",
			preview: "Показать действующие правила",
			previewMode: "Тип разговора",
			textMode: "Текст",
			callMode: "Голосовой звонок",
			savedRules: "Сохранённые правила",
			previewHint: "Показаны только сохранённые пользовательские инструкции. Инструкции инструментов DSH и состояние звонка добавляются отдельно. Несохранённые правки здесь не показаны."
		};
		/** Portuguese personal Agent page copy. */
		const personalPt = {
			title: "Agente pessoal",
			description: "Defina como o agente trabalha e como fala durante chamadas.",
			usage: "Escolha Voice call ao iniciar uma conversa. Estas regras só se aplicam a esse modo.",
			basePrompt: "Instruções básicas",
			baseHint: "Identidade, comunicação e execução de tarefas. Ativas em texto e voz.",
			callPrompt: "Instruções de chamada",
			callHint: "Adicionadas durante a chamada e removidas ao desligar. Peça respostas curtas e naturais.",
			defaults: "Restaurar padrões",
			cancel: "Cancelar",
			save: "Salvar",
			saving: "Salvando…",
			timing: "As alterações valem a partir da próxima solicitação ao modelo. Uma resposta em andamento mantém suas instruções.",
			readonly: "As instruções são somente leitura neste perfil.",
			loading: "Carregando instruções…",
			loadError: "Não foi possível carregar as instruções. Saia desta página e abra-a novamente.",
			saveError: "As instruções não foram salvas. O rascunho foi mantido; verifique a conexão e tente novamente.",
			conflict: "As instruções salvas mudaram em outro lugar. O rascunho foi mantido; escolha Cancelar para carregar a versão mais recente antes de editar.",
			preview: "Ver regras ativas",
			previewMode: "Tipo de conversa",
			textMode: "Texto",
			callMode: "Chamada de voz",
			savedRules: "Regras salvas",
			previewHint: "Mostra apenas as instruções personalizadas salvas. As instruções de ferramentas DSH e o estado da chamada são adicionados à parte. Edições não salvas não afetam esta prévia."
		};
		// \0dsh-voice-css:src/client/PersonalAgentSettings.module.css.mjs
		const css = ".mljxha_section{min-width:0;max-width:720px;color:var(--dsw-alias-label-primary);flex-direction:column;gap:20px;display:flex}.mljxha_header{flex-direction:column;gap:8px;display:flex}.mljxha_title{margin:0;font-size:16px;font-weight:500;line-height:24px}.mljxha_hint{color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;margin:0;font-size:12px;line-height:18px}.mljxha_field{flex-direction:column;gap:8px;min-width:0;font-size:13px;line-height:20px;display:flex}.mljxha_label{font-weight:500}.mljxha_field textarea,.mljxha_previewMode select{box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);width:100%;min-width:0;color:inherit;font:inherit;padding:8px 10px}.mljxha_field textarea{resize:vertical;min-height:120px;line-height:22px}.mljxha_actions{justify-content:space-between;align-items:center;gap:16px;display:flex}.mljxha_buttons{flex:none;gap:8px;display:flex}.mljxha_feedback{min-height:18px;margin-top:-12px}.mljxha_error{color:var(--dsw-alias-state-error-primary);overflow-wrap:anywhere;margin:0;font-size:12px;line-height:18px}.mljxha_preview{border-top:.5px solid var(--dsw-alias-border-l2);padding-top:16px;font-size:13px;line-height:20px}.mljxha_preview summary{cursor:pointer}.mljxha_previewContent{flex-direction:column;gap:12px;padding-top:16px;display:flex}.mljxha_previewMode{flex-wrap:wrap;align-items:center;gap:12px;display:flex}.mljxha_previewMode select{width:auto;max-width:100%}.mljxha_rules{background:var(--dsw-alias-bg-layer-1);border-radius:var(--dsw-radius-md);white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0;padding:12px}.mljxha_loading{color:var(--dsw-alias-label-secondary);justify-content:center;padding:40px 0;display:flex}.mljxha_spinner{animation:1s linear infinite mljxha_spin}@keyframes mljxha_spin{to{transform:rotate(360deg)}}@media (width<=480px){.mljxha_actions{flex-direction:column;align-items:flex-start}.mljxha_buttons{align-self:flex-end}}@media (pointer:coarse){.mljxha_field textarea,.mljxha_previewMode select{font-size:16px}}@media (prefers-reduced-motion:reduce){.mljxha_spinner{animation:none}}";
		const tagId = "@deepseek-ai/dsh-client-ui-voice-conversation/src/client/PersonalAgentSettings.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@deepseek-ai/dsh-client-ui-voice-conversation";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		var PersonalAgentSettings_module_css_default = {
			"actions": "mljxha_actions",
			"buttons": "mljxha_buttons",
			"error": "mljxha_error",
			"feedback": "mljxha_feedback",
			"field": "mljxha_field",
			"header": "mljxha_header",
			"hint": "mljxha_hint",
			"label": "mljxha_label",
			"loading": "mljxha_loading",
			"preview": "mljxha_preview",
			"previewContent": "mljxha_previewContent",
			"previewMode": "mljxha_previewMode",
			"rules": "mljxha_rules",
			"section": "mljxha_section",
			"spin": "mljxha_spin",
			"spinner": "mljxha_spinner",
			"title": "mljxha_title"
		};
		// src/client/PersonalAgentSettings.tsx
		/** Editable personal instructions and a read-only preview of the saved rule layers. */
		/**
		* Render the two prompt layers without applying unsaved drafts to the Agent.
		* @param props - bound editor state, commands and locale.
		* @returns one personal Agent settings page.
		*/
		function PersonalAgentSettings({ open, close, edit, defaults, cancel, apply, usePersonalSettings, t }) {
			const state = usePersonalSettings((value) => value);
			(0, react.useEffect)(() => {
				open();
				return close;
			}, [open, close]);
			const disabled = state.busy || !state.writable;
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				className: PersonalAgentSettings_module_css_default.section,
				"data-personal-agent-settings": true,
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("header", {
					className: PersonalAgentSettings_module_css_default.header,
					children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h2", {
						className: PersonalAgentSettings_module_css_default.title,
						children: t("title")
					}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: PersonalAgentSettings_module_css_default.hint,
						children: t("description")
					})]
				}), !state.draft ? state.failure ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: PersonalAgentSettings_module_css_default.error,
					role: "alert",
					children: t(state.failure)
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
					className: PersonalAgentSettings_module_css_default.loading,
					role: "status",
					"aria-label": t("loading"),
					children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconLoadingOutlineRegular, {
						className: PersonalAgentSettings_module_css_default.spinner,
						size: 20
					})
				}) : /* @__PURE__ */ (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
						className: PersonalAgentSettings_module_css_default.hint,
						children: t("usage")
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						className: PersonalAgentSettings_module_css_default.field,
						children: [
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: PersonalAgentSettings_module_css_default.label,
								children: t("callPrompt")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
								className: PersonalAgentSettings_module_css_default.hint,
								children: t("callHint")
							}),
							/* @__PURE__ */ (0, react_jsx_runtime.jsx)("textarea", {
								"aria-label": t("callPrompt"),
								rows: 7,
								disabled,
								value: state.draft.callPrompt,
								onChange: (event) => {
									edit("callPrompt", event.target.value);
								}
							})
						]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
						className: PersonalAgentSettings_module_css_default.actions,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							className: PersonalAgentSettings_module_css_default.hint,
							children: t(state.writable ? "timing" : "readonly")
						}), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: PersonalAgentSettings_module_css_default.buttons,
							children: [
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									disabled: disabled || state.defaultCallPrompt === void 0,
									onClick: defaults,
									children: t("defaults")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									disabled: state.busy || !state.dirty && !state.failure,
									onClick: cancel,
									children: t("cancel")
								}),
								/* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									variant: "primary",
									disabled: disabled || !state.dirty,
									onClick: () => {
										apply();
									},
									children: t(state.busy ? "saving" : "save")
								})
							]
						})]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsx)("div", {
						className: PersonalAgentSettings_module_css_default.feedback,
						"aria-live": "polite",
						children: state.failure && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
							role: "alert",
							className: PersonalAgentSettings_module_css_default.error,
							children: t(state.failure)
						})
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("details", {
						className: PersonalAgentSettings_module_css_default.preview,
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("summary", { children: t("preview") }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", {
							className: PersonalAgentSettings_module_css_default.previewContent,
							children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", {
								className: PersonalAgentSettings_module_css_default.hint,
								children: t("previewHint")
							}), /* @__PURE__ */ (0, react_jsx_runtime.jsx)("pre", {
								className: PersonalAgentSettings_module_css_default.rules,
								"aria-label": t("savedRules"),
								children: state.saved?.callPrompt
							})]
						})]
					})
				] })]
			});
		}
		// src/client/mount-personal.ts
		function registerSettings(ctx) {
			const settings = new PersonalSettingsController({
				catalog: (signal) => ctx.remote.personalAgent.catalog(signal),
				ensure: () => ctx.configForms.describe().ensure(),
				form: (namespace) => ctx.configForms.get(namespace)
			});
			const actions = {
				hooks: { personalSettings: settings.state },
				open: () => {
					settings.open();
				},
				close: () => {
					settings.close();
				},
				edit: (field, value) => {
					settings.edit(field, value);
				},
				defaults: () => {
					settings.defaults();
				},
				cancel: () => {
					settings.cancel();
				},
				apply: () => settings.apply()
			};
			ctx.effect(() => ctx.locale.register(PERSONAL_NS, {
				en: personalEn,
				zh: personalZh,
				ja: personalJa,
				es: personalEs,
				fr: personalFr,
				de: personalDe,
				ru: personalRu,
				pt: personalPt
			}));
			ctx.effect(() => () => settings.dispose());
			const t = ctx.locale.bind(PERSONAL_NS);
			ctx.slots.inject("settings.section", () => ctx.slots.register({
				name: "settings.section",
				id: "personal-agent",
				order: 15,
				label: () => t("title"),
				locale: PERSONAL_NS,
				inject: () => actions
			}, PersonalAgentSettings));
		}
		/**
		* Mount generated personal Agent methods and their independent settings section.
		* @param ctx - Client plugin owner; voice calls must be disposed before this mount.
		* @returns disposer that joins editor writes before withdrawing its Remote methods.
		*/
		async function mountPersonalAgentSettings(ctx) {
			const remote = await ctx.remote.$mount(TYPERT_REMOTE);
			const ui = ctx.inject([
				"remote",
				"remote.personalAgent",
				"slots",
				"locale",
				"configForms"
			], registerSettings);
			try {
				await ui;
			} catch (error) {
				await ui.dispose();
				await remote();
				throw error;
			}
			return async () => {
				await ui.dispose();
				await remote();
			};
		}
		// src/client/index.ts
		/**
		* Mount personal prompt settings before calls that use their Host registration.
		* @param ctx - Client runtime.
		* @returns joined disposer.
		*/
		async function apply(ctx) {
			const personal = await mountPersonalAgentSettings(ctx);
			let voice;
			try {
				voice = await mountVoiceConversation(ctx, TYPERT_REMOTE$1);
			} catch (error) {
				await personal();
				throw error;
			}
			return async () => {
				try {
					await voice();
				} finally {
					await personal();
				}
			};
		}
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
