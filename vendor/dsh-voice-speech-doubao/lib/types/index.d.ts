/** Authenticated Doubao speech operations for optional browser voice calls. */
import { Context, type Volatile } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { TypertRemoteService, type RemoteStream } from '@deepseek-ai/dsh-typert-protocol';
import type { VoiceAudioChunk, VoiceSpeechCatalog, VoiceStyle, VoiceSynthesisRequest, VoiceTranscript, VoiceTranscriptionRequest } from './types.ts';
export type * from './types.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Doubao transcription and synthesis for voice conversations. */
        voiceSpeech: VoiceSpeechDoubao;
    }
}
/** Host connection, request limits, and browser recording preferences. */
export interface Config {
    asrProvider: Volatile<'deepseek' | 'doubao'>;
    ttsProvider: Volatile<'deepseek' | 'doubao'>;
    deepseekSpeaker: Volatile<'stella' | 'tide'>;
    deepseekApiKeyEnv: string;
    deepseekAsrUrl: string;
    deepseekTtsUrl: string;
    /** Doubao final-result ASR WebSocket URL. */
    asrUrl: string;
    /** Doubao unidirectional TTS SSE URL. */
    ttsUrl: string;
    /** ASR resource granted to the configured speech credentials. */
    asrResourceId: string;
    /** TTS resource matching the selected speaker. */
    ttsResourceId: string;
    /** Doubao speaker identifier. */
    speaker: Volatile<string>;
    /** Provider speech rate, captured when each synthesis request starts. */
    speechRate: Volatile<number>;
    /** Provider pitch adjustment, captured when each synthesis request starts. */
    pitch: Volatile<number>;
    /** Instruction preset for speakers with verified support. */
    style: Volatile<VoiceStyle>;
    /** Synthesis sample rate in Hz. */
    sampleRate: 16000 | 24000 | 48000;
    /** Credential reference for new-console authentication. */
    apiKeyEnv: string;
    /** Credential reference for the old-console application identifier. */
    appIdEnv: string;
    /** Credential reference for the old-console access token. */
    accessTokenEnv: string;
    /** Overall deadline for each provider operation. */
    timeoutMs: number;
    /** Maximum decoded WAV bytes. */
    maxAudioBytes: number;
    /** Maximum decoded synthesized PCM bytes per request. */
    maxSynthesisBytes: number;
    /** Maximum buffered provider message or SSE frame bytes. */
    maxProviderFrameBytes: number;
    /** Maximum Unicode code points per synthesis request or transcript. */
    maxTextLength: number;
    /** Silence duration ending a browser recording. */
    silenceMs: number;
    /** Maximum browser utterance duration. */
    maxUtteranceMs: number;
    /** Browser microphone RMS threshold. */
    threshold: Volatile<number>;
    /** Sustained speech required before interrupting playback; zero detects immediately. */
    minSpeechMs: Volatile<number>;
}
/** Raw plugin configuration; volatile values become stable references after validation. */
export type Options = Partial<{
    [K in keyof Config]: Config[K] extends Volatile<infer T> ? T : Config[K];
}>;
/** Speech audio is transient; the Client owns ordinary Session text submission. */
export default class VoiceSpeechDoubao extends TypertRemoteService {
    private readonly config;
    static inject: string[];
    static Config: z<Options, Config>;
    private readonly lifetime;
    private readonly pending;
    private readonly settingsNamespace;
    constructor(ctx: Context, config: Config);
    /**
     * Read recording and playback preferences without starting provider requests.
     * @param signal - caller cancellation for this Remote request.
     * @returns safe browser settings; credential values are never included.
     */
    catalog(signal: AbortSignal): VoiceSpeechCatalog;
    /**
     * Transcribe one complete WAV recording without submitting to an Agent.
     * @param request - canonical base64 16 kHz mono PCM16 WAV.
     * @param signal - caller cancellation; settlement waits for transport cleanup.
     * @returns final recognized text, empty when no speech was recognized.
     */
    transcribe(request: VoiceTranscriptionRequest, signal: AbortSignal): Promise<VoiceTranscript>;
    /**
     * Stream consecutive PCM16 little-endian mono audio chunks for one sentence.
     * @param request - plain text with optional one-request preview preferences.
     * @param signal - caller cancellation; stops and joins the upstream request.
     * @returns base64 audio chunks; a failure after output leaves partial audio.
     */
    synthesize(request: VoiceSynthesisRequest, signal: AbortSignal): RemoteStream<VoiceAudioChunk>;
    private savedVoice;
    private validatePreferences;
    private begin;
    private deepseekAuth;
    private auth;
    private failure;
    private validateUrl;
}
